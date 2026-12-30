import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

export const MAX_MEMBER_RANGE_MS = 31 * 86400000;

export function splitRangeByMonth(startIso, endIso, timeZone = 'Asia/Taipei', maxMonths = 120) {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    throw new Error('時間區間不正確。');
  }
  if (endMs - startMs <= MAX_MEMBER_RANGE_MS) {
    return [{
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      label: formatInTimeZone(new Date(startMs), timeZone, 'yyyy-MM')
    }];
  }
  const ranges = [];
  let cursorMs = startMs;
  while (cursorMs < endMs) {
    if (ranges.length >= maxMonths) {
      throw new Error(`單次自動拆單最多支援 ${maxMonths} 個月份，請縮短日期區間。`);
    }
    const ym = formatInTimeZone(new Date(cursorMs), timeZone, 'yyyy-MM');
    const [year, month] = ym.split('-').map(Number);
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextMonthStartStr = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01T00:00:00`;
    let nextBoundaryMs = fromZonedTime(nextMonthStartStr, timeZone).getTime();
    if (!Number.isFinite(nextBoundaryMs) || nextBoundaryMs <= cursorMs) {
      nextBoundaryMs = cursorMs + MAX_MEMBER_RANGE_MS;
    }
    const chunkEndMs = Math.min(endMs, nextBoundaryMs, cursorMs + MAX_MEMBER_RANGE_MS);
    ranges.push({
      start: new Date(cursorMs).toISOString(),
      end: new Date(chunkEndMs).toISOString(),
      label: ym
    });
    cursorMs = chunkEndMs;
  }
  return ranges;
}

export function groupTargetsByMonth(targets, timeZone = 'Asia/Taipei', maxMonths = 120) {
  const byMonth = new Map();
  for (const target of targets) {
    const chunks = splitRangeByMonth(target.start, target.end, timeZone, maxMonths);
    for (const chunk of chunks) {
      if (!byMonth.has(chunk.label)) byMonth.set(chunk.label, []);
      byMonth.get(chunk.label).push({
        id: target.id,
        ...(target.segment ? { segment: target.segment } : {}),
        start: chunk.start,
        end: chunk.end
      });
    }
  }
  return [...byMonth.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, monthTargets]) => ({ month, targets: monthTargets }));
}
