import {readFileSync, statSync} from 'node:fs';
import {basename, dirname, join, resolve} from 'node:path';

let cachedCatalog = null;
let cachedKey = '';

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function splitAliases(value) {
  return String(value || '')
    .split(/[\s,;/]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

export function resolveStationInfoPath(d) {
  const row = d.prepare(
    "SELECT storage_path FROM files WHERE LOWER(name) = 'station_infos.csv' AND (external_url IS NULL OR external_url = '') ORDER BY created_at DESC LIMIT 1",
  ).get();
  if (row?.storage_path) return row.storage_path;
  const base = dirname(resolve(process.env.DATABASE_PATH || './data/aslung.sqlite'));
  return join(base, 'uploads', 'f_90c01f294e5a4484.csv');
}

export function loadStationCatalog(d) {
  const filePath = resolveStationInfoPath(d);
  let st;
  try {
    st = statSync(filePath);
  } catch {
    return {stations: [], byStno: new Map(), cities: [], aliasesOf: s => [s], fileName: basename(filePath)};
  }
  const key = `${filePath}:${st.mtimeMs}:${st.size}`;
  if (cachedCatalog && cachedKey === key) return cachedCatalog;

  const text = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (!lines.length) {
    return {stations: [], byStno: new Map(), cities: [], aliasesOf: s => [s], fileName: basename(filePath)};
  }
  const header = parseCsvLine(lines[0]).map(h => h.toLowerCase());
  const idx = name => header.indexOf(name);
  const iStno = idx('stno');
  const iLoc = idx('location');
  const iCity = idx('city');
  const iTown = idx('town');
  const iLon = idx('lon');
  const iLat = idx('lat');
  const iHeight = idx('height');
  const iStart = idx('start_date');
  const iEnd = idx('end_date');
  const iStatus = idx('status');
  const iAddr = idx('address');
  const iNew = idx('new_stno');
  const iOrig = idx('original_stno');

  const stations = [];
  const byStno = new Map();
  const citySet = new Set();
  const aliasGroups = new Map();

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const stno = (iStno >= 0 ? cols[iStno] : cols[0] || '').trim();
    if (!stno) continue;
    const newStnos = iNew >= 0 ? splitAliases(cols[iNew]) : [];
    const origStnos = iOrig >= 0 ? splitAliases(cols[iOrig]) : [];
    const entry = {
      stno,
      location: iLoc >= 0 ? cols[iLoc] || '' : '',
      city: iCity >= 0 ? cols[iCity] || '' : '',
      town: iTown >= 0 ? cols[iTown] || '' : '',
      lon: iLon >= 0 ? cols[iLon] || '' : '',
      lat: iLat >= 0 ? cols[iLat] || '' : '',
      height: iHeight >= 0 ? cols[iHeight] || '' : '',
      start_date: iStart >= 0 ? cols[iStart] || '' : '',
      end_date: iEnd >= 0 ? cols[iEnd] || '' : '',
      status: iStatus >= 0 ? cols[iStatus] || '' : '',
      address: iAddr >= 0 ? cols[iAddr] || '' : '',
      new_stno: iNew >= 0 ? cols[iNew] || '' : '',
      original_stno: iOrig >= 0 ? cols[iOrig] || '' : '',
    };
    stations.push(entry);
    if (!byStno.has(stno)) byStno.set(stno, entry);
    if (entry.city) citySet.add(entry.city);

    const group = new Set([stno, ...newStnos, ...origStnos]);
    for (const code of group) {
      let existing = aliasGroups.get(code);
      if (!existing) {
        existing = new Set();
        aliasGroups.set(code, existing);
      }
      for (const member of group) existing.add(member);
    }
  }

  const cities = [...citySet].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  const aliasesOf = stno => {
    const clean = String(stno || '').trim();
    if (!clean) return [];
    const set = aliasGroups.get(clean);
    return set ? [...set] : [clean];
  };

  cachedCatalog = {stations, byStno, cities, aliasesOf, fileName: basename(filePath)};
  cachedKey = key;
  return cachedCatalog;
}

export function indexCsvBufferStations(csvBuffer) {
  const counts = new Map();
  let pos = 0;
  const len = csvBuffer.length;
  // Skip UTF-8 BOM if present
  if (len >= 3 && csvBuffer[0] === 0xef && csvBuffer[1] === 0xbb && csvBuffer[2] === 0xbf) pos = 3;
  // Skip header line
  const firstNl = csvBuffer.indexOf(10, pos);
  if (firstNl < 0) return counts;
  pos = firstNl + 1;

  while (pos < len) {
    let nl = csvBuffer.indexOf(10, pos);
    if (nl < 0) nl = len;
    if (nl > pos) {
      const comma = csvBuffer.indexOf(44, pos);
      const endOfField = comma >= 0 && comma < nl ? comma : nl;
      let end = endOfField;
      if (end > pos && csvBuffer[end - 1] === 13) end--;
      if (end > pos) {
        let start = pos;
        if (csvBuffer[start] === 34 && csvBuffer[end - 1] === 34 && end - start >= 2) {
          start++;
          end--;
        }
        const stno = csvBuffer.subarray(start, end).toString('utf8').trim();
        if (stno) counts.set(stno, (counts.get(stno) || 0) + 1);
      }
    }
    pos = nl + 1;
  }
  return counts;
}

export function extractStationCsvFromBuffer(csvBuffer, targetStnos, {limit = Infinity} = {}) {
  const targets = new Set(targetStnos.map(s => String(s).trim()).filter(Boolean));
  let pos = 0;
  const len = csvBuffer.length;
  if (len >= 3 && csvBuffer[0] === 0xef && csvBuffer[1] === 0xbb && csvBuffer[2] === 0xbf) pos = 3;
  const firstNl = csvBuffer.indexOf(10, pos);
  if (firstNl < 0) return {headerLine: '', lines: [], totalMatched: 0};

  const headerLine = csvBuffer.subarray(pos, firstNl).toString('utf8').replace(/\r$/, '');
  pos = firstNl + 1;
  const lines = [];
  let totalMatched = 0;

  while (pos < len) {
    let nl = csvBuffer.indexOf(10, pos);
    if (nl < 0) nl = len;
    if (nl > pos) {
      const comma = csvBuffer.indexOf(44, pos);
      const endOfField = comma >= 0 && comma < nl ? comma : nl;
      let end = endOfField;
      if (end > pos && csvBuffer[end - 1] === 13) end--;
      if (end > pos) {
        let start = pos;
        if (csvBuffer[start] === 34 && csvBuffer[end - 1] === 34 && end - start >= 2) {
          start++;
          end--;
        }
        const stno = csvBuffer.subarray(start, end).toString('utf8').trim();
        if (targets.has(stno)) {
          totalMatched++;
          if (lines.length < limit) {
            lines.push(csvBuffer.subarray(pos, nl).toString('utf8').replace(/\r$/, ''));
          }
        }
      }
    }
    pos = nl + 1;
  }
  return {headerLine, lines, totalMatched};
}

export function parseCsvRows(headerLine, lines) {
  const headers = parseCsvLine(headerLine);
  const rows = lines.map(line => parseCsvLine(line));
  return {headers, rows};
}

function encodeCsvCell(value) {
  const s = String(value ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function filterCsvBufferColumns(csvBuffer, isAllowed) {
  if (!isAllowed) return csvBuffer;
  const text = csvBuffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  if (!lines.length || !lines[0]) return csvBuffer;
  const headers = parseCsvLine(lines[0]);
  const keepIndices = [];
  for (let i = 0; i < headers.length; i++) {
    if (isAllowed(headers[i])) keepIndices.push(i);
  }
  if (keepIndices.length === headers.length) return csvBuffer;
  const out = [];
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (!line && li === lines.length - 1) continue;
    if (!line) {
      out.push('');
      continue;
    }
    const cols = parseCsvLine(line);
    out.push(keepIndices.map(idx => encodeCsvCell(cols[idx] ?? '')).join(','));
  }
  return Buffer.from(out.join('\r\n') + '\r\n', 'utf8');
}
