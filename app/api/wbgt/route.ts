import {createReadStream} from "node:fs";
import {Readable} from "node:stream";
import {auditOperation, setActivityAction} from "@/lib/activity-server";
import {limitedBody, HttpSecurityError} from "@/lib/http-security.mjs";
import {registrationMailer} from "@/lib/registration-mail";
import {identity, writeGuard, AppError, fail} from "@/lib/server";
import {getConnection} from "@/lib/store.mjs";
import {ensureFileAccessSchema, fileContext} from "@/lib/file-access.mjs";
import {allowedDatasetFields} from "@/lib/field-access.mjs";
import {
  WbgtError,
  listWbgtData,
  uploadWbgtFile,
  enqueueWbgtUpload,
  enqueueWbgtBatchFiles,
  setCurrentWbgtVersion,
  deleteWbgtVersion,
  deleteWbgtMonth,
  deleteWbgtBatch,
  previewWbgtVersion,
  createFilteredWbgtSingleZipStream,
  getWbgtVersionFile,
  recordWbgtDownload,
  enqueueWbgtBatchExport,
  getWbgtExportJobFile,
  clearFinishedWbgtUploadJobs,
  searchWbgtStations,
  listWbgtStationMonths,
  previewWbgtStation,
  enqueueWbgtStationExport,
  triggerWbgtStationIndexBackfill,
  canUseWbgtBatchExport,
  getWbgtBatchExportPolicy,
} from "@/lib/wbgt.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = {"Cache-Control": "no-store"};

function failure(e: unknown) {
  return fail(e instanceof WbgtError || e instanceof HttpSecurityError ? new AppError(e.status, e.message) : e);
}

export async function GET(req: Request) {
  try {
    const me = await identity(req);
    const d = getConnection();
    const q = new URL(req.url).searchParams;

    if (q.has("preview")) {
      const versionId = Number(q.get("preview"));
      const fp = allowedDatasetFields(d, me, "wbgt");
      const data = await previewWbgtVersion(d, versionId, 100, fp.fields);
      return Response.json(data, {headers: noStore});
    }

    if (q.has("stationSearch")) {
      const result = searchWbgtStations(d, {
        q: q.get("q") || "",
        city: q.get("city") || "",
        stationType: q.get("stationType") || "ALL",
      });
      return Response.json(result, {headers: noStore});
    }

    if (q.has("stationMonths")) {
      const result = listWbgtStationMonths(d, {
        stno: q.get("stno") || "",
        stnos: (q.get("stnos") || "").split(",").filter(Boolean),
        stationType: q.get("stationType") || "ALL",
        monthFrom: q.get("monthFrom") || "",
        monthTo: q.get("monthTo") || "",
      });
      return Response.json(result, {headers: noStore});
    }

    if (q.has("stationPreview")) {
      const versionId = Number(q.get("versionId"));
      const stno = q.get("stno") || "";
      const stnos = (q.get("stnos") || "").split(",").filter(Boolean);
      const fp = allowedDatasetFields(d, me, "wbgt");
      const data = await previewWbgtStation(d, {versionId, stno, stnos, limit: 100, allowedFields: fp.fields});
      return Response.json(data, {headers: noStore});
    }

    if (q.has("download")) {
      const versionId = Number(q.get("download"));
      const {row, fullPath} = await getWbgtVersionFile(d, versionId);
      const fp = allowedDatasetFields(d, me, "wbgt");
      recordWbgtDownload(d, {
        versionId: row.id,
        stationType: row.station_type,
        yearMonth: row.year_month,
        version: row.version,
        userEmail: me.email,
        userRole: me.role,
        downloadType: "single",
      });
      const zipName = `WBGT_${row.station_type}_${row.year_month}_v${row.version}.zip`;
      const stream = fp.restricted
        ? Readable.toWeb(await createFilteredWbgtSingleZipStream(fullPath, row.csv_filename, fp.fields)) as ReadableStream
        : Readable.toWeb(createReadStream(fullPath)) as ReadableStream;
      return new Response(stream, {
        headers: {
          ...noStore,
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${zipName}"`,
        },
      });
    }

    if (q.has("exportJob")) {
      const jobId = String(q.get("exportJob") || "");
      const {job, stream} = await getWbgtExportJobFile(d, jobId, me.email, me.role === "admin");
      const filename = `WBGT_batch_${job.id.slice(0, 8)}.zip`;
      return new Response(Readable.toWeb(stream()) as ReadableStream, {
        headers: {
          ...noStore,
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
    }

    ensureFileAccessSchema(d);
    let shortcutFile: {fileId:string;label:string;fileName:string;canDownload:boolean} | null = null;
    const scRow = d.prepare("SELECT value FROM file_access_state WHERE key='wbgt_shortcut_file'").get() as {value:string}|undefined;
    if (scRow?.value) {
      try {
        const parsed = JSON.parse(scRow.value);
        if (parsed?.fileId) {
          const ctx = fileContext(d, me);
          const f = ctx.files.get(parsed.fileId);
          if (f) {
            shortcutFile = {
              fileId: f.id,
              label: String(parsed.label || "").trim() || f.name,
              fileName: f.name,
              canDownload: !!ctx.effective("file", f.id).download,
            };
          }
        }
      } catch {}
    }
    const availableFiles = me.role === "admin"
      ? d.prepare("SELECT id, name FROM files WHERE external_url IS NULL OR external_url='' ORDER BY name").all()
      : [];
    return Response.json({
      ...listWbgtData(d, {isAdmin: me.role === "admin", ownerEmail: me.email}),
      shortcutFile,
      availableFiles,
      canBatchExport: canUseWbgtBatchExport(d, me),
      ...(me.role === "admin" ? {batchExportPolicy: getWbgtBatchExportPolicy(d)} : {}),
    }, {headers: noStore});
  } catch (e) {
    return failure(e);
  }
}

async function handlePOST(req: Request) {
  try {
    writeGuard(req);
    const me = await identity(req);
    const d = getConnection();
    const contentType = req.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      if (me.role !== "admin") throw new AppError(403, "只有系統管理員可以上傳 WBGT 資料。");
      const bytes = await limitedBody(req, 128 * 1024 * 1024);
      let form: FormData;
      try {
        form = await new Request(req.url, {method: "POST", headers: req.headers, body: bytes as BodyInit}).formData();
      } catch {
        throw new AppError(400, "請使用檔案上傳表單。");
      }
      const stationType = String(form.get("stationType") || "");
      const yearMonth = String(form.get("yearMonth") || "");
      const note = String(form.get("note") || "");
      const background = String(form.get("background") || "") === "1";
      const batchFiles = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
      if (batchFiles.length > 0) {
        const items = await Promise.all(batchFiles.map(async (f) => ({filename: f.name, buffer: Buffer.from(await f.arrayBuffer())})));
        const job = await enqueueWbgtBatchFiles(d, {stationType, yearMonth, items, note, actor: me.email});
        setActivityAction(req, "wbgt.upload.batchQueue", `${items.length}:${job.id}`);
        return Response.json({ok: true, job}, {status: 202, headers: noStore});
      }
      const file = form.get("file");
      if (!(file instanceof File) || !file.size) throw new AppError(400, "請選擇要上傳的 CSV 或 ZIP 檔案。");
      const buffer = Buffer.from(await file.arrayBuffer());
      if (background) {
        const job = await enqueueWbgtUpload(d, {
          stationType,
          yearMonth,
          filename: file.name,
          buffer,
          note,
          actor: me.email,
        });
        setActivityAction(req, "wbgt.upload.queue", `${file.name}:${job.id}`);
        return Response.json({ok: true, job}, {status: 202, headers: noStore});
      }
      const created = await uploadWbgtFile(d, {
        stationType,
        yearMonth,
        filename: file.name,
        buffer,
        note,
        actor: me.email,
      });
      setActivityAction(req, "wbgt.upload", `${created.station_type}:${created.year_month}:v${created.version}`);
      return Response.json({ok: true, version: created}, {headers: noStore});
    }

    const p = await req.json();
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new AppError(400, "表單內容不正確。");

    const parseStrList = (v: unknown) =>
      Array.isArray(v)
        ? v.map((x) => String(x || "").trim()).filter(Boolean)
        : typeof v === "string"
          ? v.split(",").map((s) => s.trim()).filter(Boolean)
          : [];
    const parseNumList = (v: unknown) =>
      Array.isArray(v)
        ? v.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
        : typeof v === "string"
          ? v.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0)
          : [];

    if (p.action === "batchExport") {
      if (!canUseWbgtBatchExport(d, me)) {
        throw new AppError(403, "您目前的帳號或群組尚未開放一般「多月批次打包」下載，請改用「依測站搜尋」抽取或聯絡管理員。");
      }
      const fp = allowedDatasetFields(d, me, "wbgt");
      const job = enqueueWbgtBatchExport(d, {
        owner: me.email,
        ownerRole: me.role,
        versionIds: parseNumList(p.versionIds),
        allowedFields: fp.fields,
        onNotify: async ({id, owner, expiresAt}: {id: string; owner: string; expiresAt: Date}) => {
          await registrationMailer().wbgtExportReady(owner, id, expiresAt);
        },
      });
      setActivityAction(req, "wbgt.batchExport", job.id);
      return Response.json({ok: true, job}, {headers: noStore});
    }

    if (p.action === "stationMonths") {
      const result = listWbgtStationMonths(d, {
        stno: p.stno || "",
        stnos: parseStrList(p.stnos),
        stationType: p.stationType || "ALL",
        monthFrom: p.monthFrom || "",
        monthTo: p.monthTo || "",
      });
      return Response.json(result, {headers: noStore});
    }

    if (p.action === "stationBatchDownload") {
      const fp = allowedDatasetFields(d, me, "wbgt");
      const stnosList = parseStrList(p.stnos);
      const job = enqueueWbgtStationExport(d, {
        owner: me.email,
        ownerRole: me.role,
        stno: p.stno,
        stnos: stnosList,
        versionIds: parseNumList(p.versionIds),
        allowedFields: fp.fields,
        onNotify: async ({id, owner, expiresAt}: {id: string; owner: string; expiresAt: Date}) => {
          await registrationMailer().wbgtExportReady(owner, id, expiresAt);
        },
      });
      const stSummary = stnosList.length > 5 ? `${stnosList.slice(0, 5).join(",")}...(${stnosList.length})` : (stnosList.join(",") || String(p.stno || ""));
      setActivityAction(req, "wbgt.stationExport", `${stSummary}:${job.id}`);
      return Response.json({ok: true, job}, {headers: noStore});
    }

    if (me.role !== "admin") throw new AppError(403, "只有系統管理員可以管理 WBGT 版本。");

    if (p.action === "backfillStationIndex") {
      const stats = triggerWbgtStationIndexBackfill(d);
      setActivityAction(req, "wbgt.backfillStationIndex", `${stats.indexed}/${stats.total}`);
      return Response.json({ok: true, ...stats}, {headers: noStore});
    }

    if (p.action === "setCurrentVersion") {
      const updated = setCurrentWbgtVersion(d, p.versionId);
      setActivityAction(req, "wbgt.setCurrent", `${updated.station_type}:${updated.year_month}:v${updated.version}`);
      return Response.json({ok: true, version: updated}, {headers: noStore});
    }

    if (p.action === "deleteVersion") {
      await deleteWbgtVersion(d, p.versionId);
      setActivityAction(req, "wbgt.deleteVersion", String(p.versionId));
      return Response.json({ok: true}, {headers: noStore});
    }

    if (p.action === "deleteMonth") {
      const res = await deleteWbgtMonth(d, p.stationType, p.yearMonth);
      setActivityAction(req, "wbgt.deleteMonth", `${p.stationType}:${p.yearMonth}`);
      return Response.json(res, {headers: noStore});
    }

    if (p.action === "deleteBatch") {
      const res = await deleteWbgtBatch(d, p.versionIds);
      setActivityAction(req, "wbgt.deleteBatch", `${res.months} months`);
      return Response.json(res, {headers: noStore});
    }

    if (p.action === "clearUploadJobs") {
      const res = clearFinishedWbgtUploadJobs(d);
      setActivityAction(req, "wbgt.clearUploadJobs", `${res.deleted}`);
      return Response.json(res, {headers: noStore});
    }

    if (p.action === "shortcutSave") {
      ensureFileAccessSchema(d);
      const fileId = String(p.fileId || "").trim();
      const label = String(p.label || "").trim().slice(0, 80);
      if (fileId) {
        const f = d.prepare("SELECT id FROM files WHERE id=?").get(fileId);
        if (!f) throw new AppError(404, "找不到指定的檔案。");
      }
      d.prepare("INSERT OR REPLACE INTO file_access_state(key, value) VALUES('wbgt_shortcut_file', ?)").run(
        JSON.stringify({fileId, label})
      );
      setActivityAction(req, "wbgt.shortcutSave", fileId || "clear");
      return Response.json({ok: true, fileId, label}, {headers: noStore});
    }

    throw new AppError(400, "不支援的操作。");
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  return auditOperation(request, () => handlePOST(request));
}
