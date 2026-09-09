/**
 * Sheet date parsing/formatting (spec/data.md → "Date parsing and formatting").
 *
 * Pure: no clock, no I/O. Naive wall-clock values are interpreted in the given
 * IANA timezone using Intl only (no extra dependencies).
 *
 * Reads accept `d/M/yyyy`, `dd/MM/yyyy`, `d/M/yy` (→ 20yy), `yyyy-MM-dd`, and
 * `M/d/yyyy` only when a day-first reading is impossible, optionally followed
 * by ` H:mm[:ss]`. Writes are `dd/MM/yyyy` and `dd/MM/yyyy HH:mm`.
 */

interface WallParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const partsCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string): Intl.DateTimeFormat {
  let f = partsCache.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsCache.set(timezone, f);
  }
  return f;
}

/** Wall-clock parts of an instant in `timezone`. */
export function wallParts(date: Date, timezone: string): WallParts {
  const out: WallParts = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const p of formatter(timezone).formatToParts(date)) {
    const n = Number(p.value);
    switch (p.type) {
      case "year":
        out.year = n;
        break;
      case "month":
        out.month = n;
        break;
      case "day":
        out.day = n;
        break;
      case "hour":
        out.hour = n === 24 ? 0 : n;
        break;
      case "minute":
        out.minute = n;
        break;
      case "second":
        out.second = n;
        break;
      default:
        break;
    }
  }
  return out;
}

function offsetMinutes(utcMs: number, timezone: string): number {
  const w = wallParts(new Date(utcMs), timezone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - utcMs) / 60000);
}

/** Interpret naive wall-clock parts in `timezone` and return the instant. */
export function zonedToUtc(parts: WallParts, timezone: string): Date {
  const naive = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const off1 = offsetMinutes(naive, timezone);
  let utc = naive - off1 * 60000;
  const off2 = offsetMinutes(utc, timezone);
  if (off2 !== off1) utc = naive - off2 * 60000;
  return new Date(utc);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function validDay(year: number, month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

const DATE_RE =
  /^(\d{1,4})([/\-.])(\d{1,2})\2(\d{1,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * Parse a sheet cell into an instant. Returns null when the cell is blank or
 * not a recognised date. Day-first is always tried before month-first.
 */
export function parseSheetDate(cell: string, timezone: string): Date | null {
  const s = cell.replace(/\s+/g, " ").trim();
  if (!s) return null;
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[3]);
  const c = Number(m[4]);
  const hour = m[5] !== undefined ? Number(m[5]) : 0;
  const minute = m[6] !== undefined ? Number(m[6]) : 0;
  const second = m[7] !== undefined ? Number(m[7]) : 0;
  if (hour > 23 || minute > 59 || second > 59) return null;

  let year: number;
  let month: number;
  let day: number;

  if (m[1]!.length === 4) {
    // yyyy-MM-dd (any separator)
    year = a;
    month = b;
    day = c;
    if (!validDay(year, month, day)) return null;
  } else {
    if (m[4]!.length === 2) year = 2000 + c;
    else if (m[4]!.length === 4) year = c;
    else return null;
    if (validDay(year, b, a)) {
      day = a;
      month = b;
    } else if (validDay(year, a, b)) {
      // M/d/yyyy fallback — only when day-first is impossible.
      month = a;
      day = b;
    } else {
      return null;
    }
  }
  return zonedToUtc({ year, month, day, hour, minute, second }, timezone);
}

function two(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** `dd/MM/yyyy` in `timezone`. */
export function formatSheetDate(date: Date, timezone: string): string {
  const w = wallParts(date, timezone);
  return `${two(w.day)}/${two(w.month)}/${w.year}`;
}

/** `dd/MM/yyyy HH:mm` in `timezone`. */
export function formatSheetDateTime(date: Date, timezone: string): string {
  const w = wallParts(date, timezone);
  return `${two(w.day)}/${two(w.month)}/${w.year} ${two(w.hour)}:${two(w.minute)}`;
}

/** True when both instants fall on the same calendar day in `timezone`. */
export function sameCalendarDay(a: Date, b: Date, timezone: string): boolean {
  return formatSheetDate(a, timezone) === formatSheetDate(b, timezone);
}

/** True when both instants share the same UTC minute (seconds ignored). */
export function sameMinute(a: Date, b: Date): boolean {
  return Math.floor(a.getTime() / 60000) === Math.floor(b.getTime() / 60000);
}
