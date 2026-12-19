import { AppError } from "./server";
import mysql from "mysql2/promise";
import {MYSQL_RAW_PROJECTION} from "./aslung-fields.mjs";

import {mysqlConfigured,sharedMysqlPool} from './mysql-options.mjs';

export function getPool():mysql.Pool {
  if (!mysqlConfigured()) throw new AppError(503, 'ASLUNG 量測資料來源尚未設定。請聯絡管理員。');
  return sharedMysqlPool((options:mysql.PoolOptions)=>mysql.createPool(options));
}

export async function fetchPage(id: string, start: string, end: string, cursor: string, limit = 1000) {
  const p = getPool();
  
  const startTime = new Date(start).toISOString().slice(0, 19).replace('T', ' ');
  const endTime = new Date(end).toISOString().slice(0, 19).replace('T', ' ');

  let cursorTime = "";
  let cursorId = 0;
  if (cursor) {
    try {
      const c = JSON.parse(Buffer.from(cursor, 'base64').toString('utf8'));
      cursorTime = c.time;
      cursorId = c.id;
    } catch {
      // invalid cursor
    }
  }

  let sql = `
    SELECT ${MYSQL_RAW_PROJECTION}
    FROM rawdata
    WHERE uid = ?
      AND time >= ?
      AND time <= ?
  `;
  const params: any[] = [id, startTime, endTime];

  if (cursorTime && cursorId) {
    sql += ` AND (time > ? OR (time = ? AND id > ?))`;
    params.push(cursorTime, cursorTime, cursorId);
  }

  sql += ` ORDER BY time ASC, id ASC LIMIT ?`;
  params.push(limit);

  let rows: any[];
  try {
    [rows] = await p.query(sql, params) as [any[], any];
  } catch (err: any) {
    if (err?.code === 'ECONNRESET' || err?.code === 'PROTOCOL_CONNECTION_LOST') {
      console.warn("MySQL connection reset, retrying query once for", id);
      try {
        [rows] = await p.query(sql, params) as [any[], any];
      } catch (retryErr: any) {
        console.error("MySQL Retry Error:", retryErr);
        throw new AppError(502, "無法連線至 EC2 MySQL 資料庫或查詢失敗。");
      }
    } else {
      console.error("MySQL Error:", err);
      throw new AppError(502, "無法連線至 EC2 MySQL 資料庫或查詢失敗。");
    }
  }

  const data = rows.map(r => {
    const t = r.time instanceof Date ? r.time : new Date(r.time + 'Z');
    const { time, ...rest } = r;
    return {
      timestamp: t.toISOString(),
      ...rest,
    };
  });

  const has_more = data.length === limit;
  let next_cursor = null;
  if (has_more) {
    const last = rows[rows.length - 1];
    const lastTimeStr = last.time instanceof Date ? last.time.toISOString().slice(0, 19).replace('T', ' ') : last.time;
    next_cursor = Buffer.from(JSON.stringify({ time: lastTimeStr, id: last.id })).toString('base64');
  }

  return {
    aslung_id: id,
    start,
    end,
    data,
    has_more,
    next_cursor
  };
}

export function csvCell(value: unknown) {
  let s = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return s;
}

export function toCsv(rows: Record<string, unknown>[]) {
  const keys = Array.from(new Set(["timestamp", ...rows.flatMap(r => Object.keys(r))]));
  return "\uFEFF" + [
    keys.map(csvCell).join(","),
    ...rows.map(r => keys.map(k => csvCell(r[k])).join(","))
  ].join("\r\n");
}
