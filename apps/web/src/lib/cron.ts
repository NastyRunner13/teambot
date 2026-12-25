// Routines run on cron expressions in a time zone. These turn one into words ("Every day at 2:31 AM and 2:31 PM") and
// a schedule picked in the editor into a cron. New routines are in the time zone of the person who makes them; ones in
// UTC (all of them, until 0.1.1) are shown in the viewer's own time, and move to it when someone edits them.

export type Frequency = 'daily' | 'weekdays' | 'weekends' | 'days' | 'hours' | 'minutes' | 'custom';

export interface SimpleSchedule {
  frequency: Frequency;
  /** Times as "HH:MM", in `timezone` (daily, weekdays, weekends, days). */
  times: string[];
  /** Days there, 0 = Sunday (days). */
  days: number[];
  /** Every this many hours or minutes. */
  every: number;
  /** The expression itself (custom). */
  cron: string;
  /** The time zone all of this is in. */
  timezone: string;
}

export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKENDS = [0, 6];

export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** Whether clocks in two zones always agree: one place can have two names (Asia/Calcutta and Asia/Kolkata). */
export function sameClock(a: string, b: string): boolean {
  if (a === b) return true;
  const year = new Date().getFullYear();
  const at = (timeZone: string, month: number) => new Date(Date.UTC(year, month, 1)).toLocaleString('en', { timeZone });
  try {
    return [0, 3, 6, 9].every((month) => at(a, month) === at(b, month));
  } catch {
    return false;
  }
}
/** Minutes to add to a local time to get UTC (Date's offset, at today's daylight saving). */
const offset = () => new Date().getTimezoneOffset();
const pad = (n: number) => String(n).padStart(2, '0');
const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));
const shiftDays = (days: number[], by: number) => [...new Set(days.map((d) => (((d + by) % 7) + 7) % 7))].sort((a, b) => a - b);

/** A cron field of plain numbers, lists and ranges; null for "*", undefined when it uses anything else. */
function expand(field: string, min: number, max: number): number[] | null | undefined {
  if (field === '*') return null;
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const range = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!range) return undefined;
    const from = Number(range[1]);
    const to = range[2] === undefined ? from : Number(range[2]);
    if (from < min || to > max || from > to) return undefined;
    for (let n = from; n <= to; n++) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/** "1,2,3,4,5" → "1-5"; other lists stay lists. */
function compress(days: number[]): string {
  const sorted = [...days].sort((a, b) => a - b);
  const contiguous = sorted.length > 2 && sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
  return contiguous ? `${sorted[0]}-${sorted.at(-1)}` : sorted.join(',');
}

const blank = (cron: string, timezone: string): SimpleSchedule => ({ frequency: 'custom', times: ['09:00'], days: [1], every: 1, cron, timezone });

export function fromCron(cron: string, timezone: string): SimpleSchedule {
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return blank(cron, timezone);
  const [min, hour, dom, month, dow] = f;
  if (dom !== '*' || month !== '*') return blank(cron, timezone);
  const step = (s: string) => s.match(/^\*\/(\d+)$/)?.[1];
  if (step(min) && hour === '*' && dow === '*') return { ...blank(cron, timezone), frequency: 'minutes', every: Number(step(min)) };
  if (min === '0' && step(hour) && dow === '*') return { ...blank(cron, timezone), frequency: 'hours', every: Number(step(hour)) };
  if (min === '0' && hour === '*' && dow === '*') return { ...blank(cron, timezone), frequency: 'hours', every: 1 };
  if (!/^\d+$/.test(min)) return blank(cron, timezone);
  const hours = expand(hour, 0, 23);
  const cronDays = expand(dow.replace(/\b7\b/g, '0'), 0, 6);
  if (!hours || cronDays === undefined) return blank(cron, timezone);
  // A routine in UTC, as a time here and how many days that moved it. Any other zone was picked on purpose.
  const convert = timezone === 'UTC';
  const local = hours.map((h) => {
    const total = h * 60 + Number(min) - (convert ? offset() : 0);
    const inDay = ((total % 1440) + 1440) % 1440;
    return { time: `${pad(Math.floor(inDay / 60))}:${pad(inDay % 60)}`, shift: Math.floor(total / 1440) };
  });
  const times = local.map((l) => l.time).sort();
  const zone = convert ? localZone() : timezone;
  if (cronDays === null) return { ...blank(cron, timezone), frequency: 'daily', times, timezone: zone };
  if (local.some((l) => l.shift !== local[0].shift)) return blank(cron, timezone);
  const days = shiftDays(cronDays, local[0].shift);
  const frequency = sameSet(days, WEEKDAYS) ? 'weekdays' : sameSet(days, WEEKENDS) ? 'weekends' : days.length === 7 ? 'daily' : 'days';
  return { ...blank(cron, timezone), frequency, times, days, timezone: zone };
}

/** The cron for a schedule, in its time zone, or an error when one cron can't express it. */
export function toCron(s: SimpleSchedule): { cron: string } | { error: string } {
  if (s.frequency === 'custom') return s.cron.trim() ? { cron: s.cron.trim() } : { error: 'Write a cron expression' };
  if (s.frequency === 'minutes') return { cron: s.every <= 1 ? '* * * * *' : `*/${s.every} * * * *` };
  if (s.frequency === 'hours') return { cron: s.every <= 1 ? '0 * * * *' : `0 */${s.every} * * *` };
  const times = [...new Set(s.times.filter((t) => /^\d{2}:\d{2}$/.test(t)))];
  if (!times.length) return { error: 'Add a time' };
  const at = times.map((t) => t.split(':').map(Number));
  const minute = at[0][1];
  if (at.some(([, m]) => m !== minute)) return { error: 'All times need the same minutes past the hour (e.g. 9:30 and 17:30)' };
  const hours = at.map(([h]) => h).sort((a, b) => a - b).join(',');
  if (s.frequency === 'daily') return { cron: `${minute} ${hours} * * *` };
  const days = s.frequency === 'weekdays' ? WEEKDAYS : s.frequency === 'weekends' ? WEEKENDS : s.days;
  if (!days.length) return { error: 'Pick at least one day' };
  return { cron: `${minute} ${hours} * * ${compress(days)}` };
}

export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function listWords(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export function describeSchedule(s: SimpleSchedule): string {
  const at = `at ${listWords(s.times.map(formatTime))}${sameClock(s.timezone, localZone()) ? '' : ` (${s.timezone} time)`}`;
  switch (s.frequency) {
    case 'minutes':
      return s.every <= 1 ? 'Every minute' : `Every ${s.every} minutes`;
    case 'hours':
      return s.every <= 1 ? 'Every hour' : `Every ${s.every} hours`;
    case 'daily':
      return `Every day ${at}`;
    case 'weekdays':
      return `Weekdays ${at}`;
    case 'weekends':
      return `Weekends ${at}`;
    case 'days':
      return s.days.length === 1 ? `Every ${DAY_LONG[s.days[0]]} ${at}` : `${listWords(s.days.map((d) => DAY_SHORT[d]))} ${at}`;
    case 'custom':
      return `Cron ${s.cron} (${s.timezone} time)`;
  }
}

export const describeCron = (cron: string, timezone: string) => describeSchedule(fromCron(cron, timezone));
