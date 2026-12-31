import {MYSQL_CHANNEL_ALIASES} from './aslung-fields.mjs';

const ASLUNG_IDENTIFIERS = new Set(['timestamp', 'timestamp_local', 'aslung_id', 'uid', 'time']);
const ASLUNG_DERIVED_SUFFIXES = ['_calibrated', '_final', '_status', '_calibration_version', '_calibration_scope'];

const ASLUNG_SELECTABLE_FIELDS = [
  'id',
  'mac',
  ...Object.values(MYSQL_CHANNEL_ALIASES),
  ...Object.keys(MYSQL_CHANNEL_ALIASES),
  ...[
    'ch15', 'ch16', 'ch17', 'ch18', 'ch19', 'ch20',
    'ch25', 'ch26', 'ch27', 'ch28',
  ],
];

const WBGT_IDENTIFIERS = new Set([
  'auto_stno', 'stno', 'std_stno', 'yyyymmddhh', 'DataTime', 'Local_DataTime', 'timezone',
]);

const WBGT_SELECTABLE_FIELDS = [
  'lat', 'lon', 'height',
  'Temperature', 'RH', 'WS', 'solar', 'airpressure',
  'dry_bulb', 'wet_bulb', 'globe_bulb_050mm', 'globe_bulb_150mm',
  'WBGTo_050mm', 'WBGTi_050mm', 'WBGTo',
  'wet_bulb temperature', 'globe_bulb temperature',
  'THX', 'HI_C', 'HI_F', 'PS_theory', 'PS_source',
  'PS01', 'TX01', 'RH01', 'WD01', 'WD02', 'WD07', 'WD08', 'PP01', 'SS01',
  'TS01', 'TS02', 'TS03', 'TS04', 'TS06', 'TS07', 'WD09', 'TG01', 'CD12', 'GR01',
  'Atmospheric Pressure', 'RH(%)', 'Wind Speed(m/s)', 'Wind Direct(360 degree)',
  'Rain(mm)', 'Sunshine Hours(hr)', 'Solar Radiation(MJ/m2)',
];

export const FIELD_ACCESS_DATASETS = [
  {
    id: 'aslung',
    zh: 'ASLUNG 設備量測資料',
    en: 'ASLUNG Measurements',
    identifiers: [...ASLUNG_IDENTIFIERS],
    fields: ASLUNG_SELECTABLE_FIELDS,
  },
  {
    id: 'wbgt',
    zh: '氣象署 WBGT 資料',
    en: 'CWA WBGT Data',
    identifiers: [...WBGT_IDENTIFIERS],
    fields: WBGT_SELECTABLE_FIELDS,
  },
];

const DATASET_MAP = new Map(FIELD_ACCESS_DATASETS.map(ds => [ds.id, ds]));
const ALIAS_TO_RAW = Object.fromEntries(Object.entries(MYSQL_CHANNEL_ALIASES).map(([raw, alias]) => [alias, raw]));
const RAW_TO_ALIAS = MYSQL_CHANNEL_ALIASES;
const ensured = new WeakSet();

export function ensureFieldAccessSchema(d) {
  if (ensured.has(d)) return;
  d.exec(`
    CREATE TABLE IF NOT EXISTS dataset_field_policies(
      dataset TEXT NOT NULL,
      subject_type TEXT NOT NULL CHECK(subject_type IN ('member','group')),
      subject_id TEXT NOT NULL,
      fields_json TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(dataset, subject_type, subject_id)
    );
    CREATE INDEX IF NOT EXISTS dataset_field_policies_subject ON dataset_field_policies(subject_type, subject_id, dataset);
  `);
  ensured.add(d);
}

export function listDatasetFieldPolicies(d) {
  ensureFieldAccessSchema(d);
  const rows = d.prepare('SELECT dataset, subject_type, subject_id, fields_json, updated_by, updated_at FROM dataset_field_policies ORDER BY dataset, subject_type, subject_id').all();
  return {
    datasets: FIELD_ACCESS_DATASETS.map(ds => ({
      id: ds.id,
      zh: ds.zh,
      en: ds.en,
      identifiers: ds.identifiers,
      fields: ds.fields,
    })),
    policies: rows.map(r => ({
      dataset: r.dataset,
      subject_type: r.subject_type,
      subject_id: r.subject_id,
      fields: (() => { try { return JSON.parse(r.fields_json); } catch { return []; } })(),
      updated_by: r.updated_by,
      updated_at: r.updated_at,
    })),
  };
}

export function saveDatasetFieldPolicy(d, actor, input) {
  ensureFieldAccessSchema(d);
  const datasetId = String(input?.dataset || '').trim();
  const ds = DATASET_MAP.get(datasetId);
  if (!ds) throw new Error('不支援的資料類型。');
  const subjectType = String(input?.subject_type || '').trim();
  if (!['member', 'group'].includes(subjectType)) throw new Error('設定對象必須為 member 或 group。');
  const rawSubjectId = String(input?.subject_id || '').trim();
  if (!rawSubjectId) throw new Error('請選擇會員或群組。');
  const subjectId = subjectType === 'member' ? rawSubjectId.toLowerCase() : rawSubjectId;

  if (subjectType === 'member') {
    const exists = d.prepare('SELECT email FROM members WHERE LOWER(email)=?').get(subjectId);
    if (!exists) throw new Error('找不到指定的會員。');
  } else {
    const exists = d.prepare('SELECT id FROM file_groups WHERE id=?').get(subjectId);
    if (!exists) throw new Error('找不到指定的群組。');
  }

  if (input?.unrestricted) {
    d.prepare('DELETE FROM dataset_field_policies WHERE dataset=? AND subject_type=? AND subject_id=?').run(datasetId, subjectType, subjectId);
    return {ok: true, unrestricted: true};
  }

  const validSet = new Set(ds.fields);
  const selected = [...new Set((Array.isArray(input?.fields) ? input.fields : []).map(String).filter(f => validSet.has(f)))];
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO dataset_field_policies(dataset, subject_type, subject_id, fields_json, updated_by, updated_at)
    VALUES(?, ?, ?, ?, ?, ?)
    ON CONFLICT(dataset, subject_type, subject_id) DO UPDATE SET
      fields_json=excluded.fields_json,
      updated_by=excluded.updated_by,
      updated_at=excluded.updated_at
  `).run(datasetId, subjectType, subjectId, JSON.stringify(selected), String(actor?.email || 'admin'), now);
  return {ok: true, unrestricted: false, fields: selected};
}

export function allowedDatasetFields(d, member, datasetId) {
  if (!member || member.role === 'admin') return {restricted: false, fields: null, source: 'admin'};
  ensureFieldAccessSchema(d);
  const email = String(member.email || '').trim().toLowerCase();
  const memberRow = email
    ? d.prepare("SELECT fields_json FROM dataset_field_policies WHERE dataset=? AND subject_type='member' AND subject_id=?").get(datasetId, email)
    : null;
  if (memberRow) {
    try {
      const list = JSON.parse(memberRow.fields_json);
      if (Array.isArray(list)) return {restricted: true, fields: new Set(list), source: 'member'};
    } catch {}
  }

  const groupRows = email
    ? d.prepare(`
        SELECT p.fields_json
        FROM file_group_members gm
        JOIN dataset_field_policies p ON p.subject_type='group' AND p.subject_id=gm.group_id AND p.dataset=?
        WHERE LOWER(gm.email)=?
      `).all(datasetId, email)
    : [];
  if (!groupRows.length) return {restricted: false, fields: null, source: 'default'};

  const union = new Set();
  for (const r of groupRows) {
    try {
      const list = JSON.parse(r.fields_json);
      if (Array.isArray(list)) list.forEach(f => union.add(String(f)));
    } catch {}
  }
  return {restricted: true, fields: union, source: 'group'};
}

export function isAslungColumnAllowed(col, allowedSet) {
  if (!allowedSet) return true;
  if (ASLUNG_IDENTIFIERS.has(col)) return true;
  if (allowedSet.has(col)) return true;
  // Keep raw channel & alias consistent if either is granted, and strip derived calibrated/final columns unless base is granted.
  if (RAW_TO_ALIAS[col] && allowedSet.has(RAW_TO_ALIAS[col])) return true;
  if (ALIAS_TO_RAW[col] && allowedSet.has(ALIAS_TO_RAW[col])) return true;
  for (const suffix of ASLUNG_DERIVED_SUFFIXES) {
    if (col.endsWith(suffix)) {
      const base = col.slice(0, -suffix.length);
      return allowedSet.has(base) || (ALIAS_TO_RAW[base] ? allowedSet.has(ALIAS_TO_RAW[base]) : false);
    }
  }
  if (col === '_quality' || col === '_calibration_scope' || col === '_background_status') return true;
  return false;
}

export function filterAslungRow(row, allowedSet) {
  if (!allowedSet || !row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (!isAslungColumnAllowed(k, allowedSet)) continue;
    if (k === '_quality' && v && typeof v === 'object' && !Array.isArray(v)) {
      const q = {};
      for (const [qk, qv] of Object.entries(v)) {
        if (isAslungColumnAllowed(qk, allowedSet)) q[qk] = qv;
      }
      out[k] = q;
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function isWbgtColumnAllowed(col, allowedSet) {
  if (!allowedSet) return true;
  if (WBGT_IDENTIFIERS.has(col)) return true;
  return allowedSet.has(col);
}
