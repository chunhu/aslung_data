export function validateTimeZone(value) {
  if (value === undefined || value === null || value === '') return 'UTC';
  const tz = String(value).trim();
  if (!tz || tz.length > 80 || /[\x00-\x1f\x7f]/.test(tz)) {
    throw Object.assign(new Error('時區格式不正確。'), {status: 400});
  }
  if (tz.toUpperCase() === 'UTC' || tz === 'Etc/UTC') return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', {timeZone: tz}).format(new Date(0));
    return tz;
  } catch {
    throw Object.assign(new Error('不支援的時區設定：' + tz), {status: 400});
  }
}

export function formatTimestampInTimeZone(value, tz) {
  if (!tz || tz === 'UTC') return '';
  const ms = Date.parse(String(value ?? ''));
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const offsetRaw = String(parts.timeZoneName || 'GMT+00:00').replace('GMT', '') || '+00:00';
  const offset = offsetRaw === '' ? '+00:00' : offsetRaw;
  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}
