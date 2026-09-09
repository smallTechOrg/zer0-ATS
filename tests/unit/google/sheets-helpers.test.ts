import { describe, it, expect } from "vitest";
import { a1, coalesceWrites, columnLetter, columnNumber, parseUpdatedRange } from "@/lib/google/sheets";

describe("columnLetter / columnNumber", () => {
  it.each([
    [1, "A"],
    [2, "B"],
    [26, "Z"],
    [27, "AA"],
    [28, "AB"],
    [52, "AZ"],
    [53, "BA"],
    [702, "ZZ"],
    [703, "AAA"],
  ])("%i → %s and back", (n, letters) => {
    expect(columnLetter(n)).toBe(letters);
    expect(columnNumber(letters)).toBe(n);
  });

  it("rejects non-positive columns", () => {
    expect(() => columnLetter(0)).toThrow(RangeError);
    expect(() => columnLetter(-3)).toThrow(RangeError);
    expect(() => columnLetter(1.5)).toThrow(RangeError);
  });
});

describe("a1", () => {
  it("quotes the tab and builds the cell reference", () => {
    expect(a1("Status tracker", 3, 2)).toBe("'Status tracker'!B3");
    expect(a1("Sheet1", 1, 1)).toBe("'Sheet1'!A1");
    expect(a1("It's here", 10, 28)).toBe("'It''s here'!AB10");
  });
});

describe("coalesceWrites", () => {
  it("returns no runs for no writes", () => {
    expect(coalesceWrites([])).toEqual([]);
  });

  it("merges contiguous same-row cells and splits gaps, rows and tabs", () => {
    const runs = coalesceWrites([
      { tab: "Master", rowIndex: 5, colIndex: 4, value: "d" },
      { tab: "Master", rowIndex: 5, colIndex: 2, value: "b" },
      { tab: "Master", rowIndex: 5, colIndex: 3, value: "c" },
      { tab: "Master", rowIndex: 5, colIndex: 7, value: "g" },
      { tab: "Master", rowIndex: 6, colIndex: 8, value: "h" },
      { tab: "Master", rowIndex: 6, colIndex: 9, value: "i" },
      { tab: "Status", rowIndex: 2, colIndex: 1, value: "s" },
    ]);
    expect(runs).toEqual([
      { tab: "Master", rowIndex: 5, startCol: 2, values: ["b", "c", "d"] },
      { tab: "Master", rowIndex: 5, startCol: 7, values: ["g"] },
      { tab: "Master", rowIndex: 6, startCol: 8, values: ["h", "i"] },
      { tab: "Status", rowIndex: 2, startCol: 1, values: ["s"] },
    ]);
  });

  it("lets the last write to the same cell win", () => {
    const runs = coalesceWrites([
      { tab: "T", rowIndex: 1, colIndex: 1, value: "old" },
      { tab: "T", rowIndex: 1, colIndex: 1, value: "new" },
    ]);
    expect(runs).toEqual([{ tab: "T", rowIndex: 1, startCol: 1, values: ["new"] }]);
  });
});

describe("parseUpdatedRange", () => {
  it("parses quoted, unquoted and escaped tab names", () => {
    expect(parseUpdatedRange("'Candidate master'!A17:M18")).toEqual({
      tab: "Candidate master",
      startRow: 17,
      startCol: 1,
      endRow: 18,
      endCol: 13,
    });
    expect(parseUpdatedRange("Sheet1!B3")).toEqual({ tab: "Sheet1", startRow: 3, startCol: 2, endRow: 3, endCol: 2 });
    expect(parseUpdatedRange("'It''s'!AA5:AB5")).toEqual({ tab: "It's", startRow: 5, startCol: 27, endRow: 5, endCol: 28 });
  });

  it("returns null for unparseable ranges", () => {
    expect(parseUpdatedRange("")).toBeNull();
    expect(parseUpdatedRange("Sheet1")).toBeNull();
    expect(parseUpdatedRange("Sheet1!1:1")).toBeNull();
  });
});
