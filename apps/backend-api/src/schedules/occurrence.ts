/**
 * Time-zone aware occurrence maths for recurring schedules, using only the platform's Intl data
 * (IANA zones, daylight-saving aware). No dependency, no network.
 */
export interface ScheduleRule {
  timezone: string;
  recurrence: 'ONCE' | 'DAILY' | 'WEEKLY';
  daysOfWeek: number[];
  startDate: string; // YYYY-MM-DD (local)
  endDate?: string | null;
  startTime: string; // HH:mm (local)
  endTime: string; // HH:mm (local); earlier than startTime = ends next day
}

export interface Occurrence {
  key: string;
  start: Date;
  end: Date;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Local wall-clock parts of `at` in `tz`. */
export function localParts(at: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second };
}

/** Offset (ms) of `tz` from UTC at instant `at`. */
function offsetAt(at: Date, tz: string) {
  const p = localParts(at, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(at.getTime() / 1000) * 1000;
}

/** Converts a local date + HH:mm in `tz` to a UTC instant (DST-safe; nonexistent times move forward). */
export function zonedToUtc(date: string, time: string, tz: string) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  let t = guess - offsetAt(new Date(guess), tz);
  t = guess - offsetAt(new Date(t), tz);
  return new Date(t);
}

function addDays(date: string, n: number) {
  const [y, m, d] = date.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
}

function weekday(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function occursOn(rule: ScheduleRule, date: string) {
  if (date < rule.startDate) return false;
  if (rule.endDate && date > rule.endDate) return false;
  if (rule.recurrence === 'ONCE') return date === rule.startDate;
  if (rule.recurrence === 'WEEKLY') return rule.daysOfWeek.includes(weekday(date));
  return true;
}

function windowFor(rule: ScheduleRule, date: string): Occurrence {
  const overnight = rule.endTime <= rule.startTime;
  return {
    key: `${date}T${rule.startTime}`,
    start: zonedToUtc(date, rule.startTime, rule.timezone),
    end: zonedToUtc(overnight ? addDays(date, 1) : date, rule.endTime, rule.timezone),
  };
}

/** The occurrence whose window contains `now`, if any (today's, or yesterday's overnight one). */
export function currentOccurrence(rule: ScheduleRule, now: Date): Occurrence | null {
  const p = localParts(now, rule.timezone);
  const today = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  for (const date of [today, addDays(today, -1)]) {
    if (!occursOn(rule, date)) continue;
    const w = windowFor(rule, date);
    if (w.start <= now && now < w.end) return w;
  }
  return null;
}

/** Upcoming occurrences starting after `from` (for the calendar view), at most `limit`, within `days`. */
export function upcomingOccurrences(rule: ScheduleRule, from: Date, days = 14, limit = 50): Occurrence[] {
  const p = localParts(from, rule.timezone);
  const start = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  const out: Occurrence[] = [];
  for (let i = -1; i <= days && out.length < limit; i++) {
    const date = addDays(start, i);
    if (!occursOn(rule, date)) continue;
    const w = windowFor(rule, date);
    if (w.end > from) out.push(w);
  }
  return out;
}

/** True once no occurrence can start any more (ONCE after its window, or past endDate). */
export function isFinished(rule: ScheduleRule, now: Date) {
  const p = localParts(now, rule.timezone);
  const today = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  const last = rule.recurrence === 'ONCE' ? rule.startDate : rule.endDate;
  if (!last) return false;
  if (today < last) return false;
  return windowFor(rule, last).end <= now;
}
