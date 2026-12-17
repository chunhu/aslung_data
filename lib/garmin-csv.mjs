const BASE_COLUMNS = [
  'connection_name',
  'watch_id',
  'source_id',
  'owner_email',
  'endpoint_id',
  'endpoint_name',
  'start_day',
  'end_day',
  'synced_at',
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function flattenObject(obj, prefix = '', out = {}) {
  for (const [key, val] of Object.entries(obj)) {
    const col = prefix ? `${prefix}.${key}` : key;
    if (val === null || val === undefined || typeof val !== 'object') {
      out[col] = val;
    } else if (Array.isArray(val)) {
      if (val.length === 0) {
        out[col] = '';
      } else if (val.every((item) => item === null || typeof item !== 'object')) {
        out[col] = val.join(';');
      } else {
        out[col] = JSON.stringify(val);
      }
    } else {
      flattenObject(val, col, out);
    }
  }
  return out;
}

function isSeriesArray(val) {
  if (!Array.isArray(val) || val.length === 0) return false;
  const first = val[0];
  return Array.isArray(first) || isPlainObject(first);
}

function maybeUtcIso(v) {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 1_000_000_000_000 && v <= 9_999_999_999_999) {
    return new Date(v).toISOString();
  }
  return null;
}

export function flattenGarminPayload(data) {
  if (Array.isArray(data)) {
    if (data.length === 0) return [{}];
    return data.map((item, idx) => {
      if (isPlainObject(item)) return {record_index: idx, ...flattenObject(item)};
      return {record_index: idx, value: Array.isArray(item) ? item.join(';') : item};
    });
  }
  if (isPlainObject(data)) {
    const seriesEntries = Object.entries(data).filter(([, v]) => isSeriesArray(v));
    if (seriesEntries.length > 0) {
      // Choose the longest series array as the primary row dimension; flatten remaining fields as context.
      seriesEntries.sort((a, b) => b[1].length - a[1].length);
      const [primaryKey, primarySeries] = seriesEntries[0];
      const context = {};
      for (const [k, v] of Object.entries(data)) {
        if (k === primaryKey) continue;
        if (isPlainObject(v)) flattenObject(v, k, context);
        else if (Array.isArray(v)) context[k] = v.every((x) => x === null || typeof x !== 'object') ? v.join(';') : JSON.stringify(v);
        else context[k] = v;
      }
      return primarySeries.map((item, idx) => {
        const row = {...context, series_field: primaryKey, series_index: idx};
        if (Array.isArray(item)) {
          if (item.length === 2) {
            row.timestamp_ms = item[0];
            const iso = maybeUtcIso(item[0]);
            if (iso) row.timestamp_utc = iso;
            row.value = item[1];
          } else {
            item.forEach((cell, i) => {
              row[`col_${i}`] = cell;
            });
          }
        } else if (isPlainObject(item)) {
          flattenObject(item, '', row);
        } else {
          row.value = item;
        }
        return row;
      });
    }
    return [flattenObject(data)];
  }
  return [{value: data}];
}

export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let str = typeof value === 'string' ? value : String(value);
  if (/^[=+\-@\t\r]/.test(str) && !/^-?\d+(\.\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function buildGarminCsv(entries) {
  const expanded = [];
  const dataCols = [];
  const seenCols = new Set(BASE_COLUMNS);

  for (const entry of entries) {
    const meta = {
      connection_name: entry.connection_name || '',
      watch_id: entry.watch_id || '',
      source_id: entry.source_id || '',
      owner_email: entry.owner_email || '',
      endpoint_id: entry.endpoint_id || '',
      endpoint_name: entry.endpoint_name || '',
      start_day: entry.start_day || '',
      end_day: entry.end_day || '',
      synced_at: entry.synced_at || '',
    };
    const rows = flattenGarminPayload(entry.data);
    for (const row of rows) {
      const merged = {...meta, ...row};
      for (const key of Object.keys(merged)) {
        if (!seenCols.has(key)) {
          seenCols.add(key);
          dataCols.push(key);
        }
      }
      expanded.push(merged);
    }
  }

  const columns = [...BASE_COLUMNS, ...dataCols];
  const lines = [columns.map(csvCell).join(',')];
  for (const row of expanded) {
    lines.push(columns.map((col) => csvCell(row[col])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
