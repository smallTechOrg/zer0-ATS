import { describe, it, expect } from "vitest";
import {
  formatSheetDate,
  formatSheetDateTime,
  parseSheetDate,
  sameCalendarDay,
  sameMinute,
} from "@/lib/google/sync/dates";

const IST = "Asia/Kolkata";

describe("parseSheetDate", () => {
  const table: [string, string][] = [
    ["07/07/2026 17:18:42", "2026-07-07T11:48:42.000Z"],
    ["25/08/26", "2026-08-24T18:30:00.000Z"],
    ["25/08/2026", "2026-08-24T18:30:00.000Z"],
    ["5/8/2026", "2026-08-04T18:30:00.000Z"],
    ["2026-08-25", "2026-08-24T18:30:00.000Z"],
    ["2026-08-25 09:15", "2026-08-25T03:45:00.000Z"],
    ["12/09/2026 15:30", "2026-09-12T10:00:00.000Z"],
    ["1/1/2026 0:05", "2025-12-31T18:35:00.000Z"],
  ];

  it.each(table)("parses %s day-first in Asia/Kolkata", (cell, iso) => {
    expect(parseSheetDate(cell, IST)?.toISOString()).toBe(iso);
  });

  it("falls back to M/d/yyyy only when day-first is impossible", () => {
    // 08/25/2026: day-first would need month 25 → impossible → August 25.
    expect(parseSheetDate("08/25/2026", IST)?.toISOString()).toBe("2026-08-24T18:30:00.000Z");
    // 05/08/2026 is 5 August, never 8 May.
    expect(parseSheetDate("05/08/2026", IST)?.toISOString()).toBe("2026-08-04T18:30:00.000Z");
  });

  it("interprets naive values in the given timezone", () => {
    expect(parseSheetDate("25/08/2026 10:00", "UTC")?.toISOString()).toBe("2026-08-25T10:00:00.000Z");
    expect(parseSheetDate("25/08/2026 10:00", "America/New_York")?.toISOString()).toBe("2026-08-25T14:00:00.000Z");
    expect(parseSheetDate("25/01/2026 10:00", "America/New_York")?.toISOString()).toBe("2026-01-25T15:00:00.000Z");
  });

  it("returns null for blanks and non-dates", () => {
    expect(parseSheetDate("", IST)).toBeNull();
    expect(parseSheetDate("   ", IST)).toBeNull();
    expect(parseSheetDate("Not Provided", IST)).toBeNull();
    expect(parseSheetDate("31/02/2026", IST)).toBeNull();
    expect(parseSheetDate("13/13/2026", IST)).toBeNull();
    expect(parseSheetDate("25/08/2026 25:00", IST)).toBeNull();
    expect(parseSheetDate("25/08/202", IST)).toBeNull();
  });
});

describe("formatSheetDate / formatSheetDateTime", () => {
  it("formats in the timezone with zero padding", () => {
    const d = new Date("2026-08-24T18:30:00.000Z");
    expect(formatSheetDate(d, IST)).toBe("25/08/2026");
    expect(formatSheetDate(d, "UTC")).toBe("24/08/2026");
    expect(formatSheetDateTime(new Date("2026-07-07T11:48:42.000Z"), IST)).toBe("07/07/2026 17:18");
    expect(formatSheetDateTime(new Date("2026-07-07T18:30:00.000Z"), IST)).toBe("08/07/2026 00:00");
  });

  it("round-trips parse → format", () => {
    for (const cell of ["07/07/2026", "25/08/2026", "01/01/2030"]) {
      expect(formatSheetDate(parseSheetDate(cell, IST)!, IST)).toBe(cell);
    }
    expect(formatSheetDate(parseSheetDate("25/08/26", IST)!, IST)).toBe("25/08/2026");
  });
});

describe("sameCalendarDay / sameMinute", () => {
  it("compares calendar days in the timezone", () => {
    const a = new Date("2026-08-24T18:30:00.000Z"); // 25/08 00:00 IST
    const b = new Date("2026-08-25T18:29:59.000Z"); // 25/08 23:59:59 IST
    expect(sameCalendarDay(a, b, IST)).toBe(true);
    expect(sameCalendarDay(a, b, "UTC")).toBe(false);
  });

  it("compares minutes ignoring seconds", () => {
    expect(sameMinute(new Date("2026-09-12T10:00:05Z"), new Date("2026-09-12T10:00:59Z"))).toBe(true);
    expect(sameMinute(new Date("2026-09-12T10:00:59Z"), new Date("2026-09-12T10:01:00Z"))).toBe(false);
  });
});
