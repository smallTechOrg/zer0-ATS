import { describe, it, expect } from "vitest";
import { fullName, matchByTokens, nameTokens, normaliseName, splitFullName } from "@/lib/names";

describe("normaliseName / fullName / splitFullName", () => {
  it("trims and collapses whitespace, preserving case", () => {
    expect(normaliseName("  Ananya   Sharma ")).toBe("Ananya Sharma");
    expect(fullName(" Ananya ", "")).toBe("Ananya");
    expect(fullName("Ananya", "Sharma")).toBe("Ananya Sharma");
  });

  it("splits first token → firstName, rest → lastName; single token → lastName ''", () => {
    expect(splitFullName("Sai Krishna Vennamaneni")).toEqual({ firstName: "Sai", lastName: "Krishna Vennamaneni" });
    expect(splitFullName("Ananya")).toEqual({ firstName: "Ananya", lastName: "" });
    expect(splitFullName("   ")).toEqual({ firstName: "", lastName: "" });
  });
});

describe("nameTokens", () => {
  it("lower-cases, strips diacritics and punctuation", () => {
    expect(nameTokens("Sai-Krishna V.")).toEqual(["sai", "krishna", "v"]);
    expect(nameTokens("José Núñez")).toEqual(["jose", "nunez"]);
    expect(nameTokens("Ananya Sharma - Feedback (1).pdf")).toEqual(["ananya", "sharma", "feedback", "pdf"]);
    expect(nameTokens("")).toEqual([]);
  });
});

describe("matchByTokens", () => {
  const candidates = [
    { id: "a", firstName: "Ananya", lastName: "Sharma" },
    { id: "b", firstName: "Rahul", lastName: "Verma" },
    { id: "c", firstName: "Rahul", lastName: "Sharma" },
    { id: "d", firstName: "Priya", lastName: "" },
    { id: "e", firstName: "Meera", lastName: "" },
    { id: "f", firstName: "Meera", lastName: "Pillai" },
  ];

  it("matches when first and last tokens are both present", () => {
    expect(matchByTokens(nameTokens("Ananya Sharma - Feedback"), candidates)).toEqual({ id: "a" });
    expect(matchByTokens(nameTokens("Verma, Rahul"), candidates)).toEqual({ id: "b" });
  });

  it("returns null when only one of the two tokens is present", () => {
    expect(matchByTokens(nameTokens("Ananya - Feedback"), candidates)).toBeNull();
    expect(matchByTokens(nameTokens("Nobody Known"), candidates)).toBeNull();
  });

  it("matches on the first token alone when lastName is empty and the first name is unique", () => {
    expect(matchByTokens(nameTokens("Priya Resume"), candidates)).toEqual({ id: "d" });
  });

  it("does not match an empty-lastName candidate whose first name is shared", () => {
    // Meera (no last name) shares a first name with Meera Pillai → only the full match counts.
    expect(matchByTokens(nameTokens("Meera Pillai - Feedback"), candidates)).toEqual({ id: "f" });
    expect(matchByTokens(nameTokens("Meera - Feedback"), candidates)).toBeNull();
  });

  it("returns 'ambiguous' when several candidates match", () => {
    expect(matchByTokens(nameTokens("Rahul Sharma Verma"), candidates)).toBe("ambiguous");
  });
});
