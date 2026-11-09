import { describe, it, expect } from "vitest";
import { aggregateFeedback, parseCriteriaScores } from "@/lib/pipeline/feedback-aggregate";

describe("aggregateFeedback", () => {
  it("averages ratings to 2 decimals and counts recommendations (rating >= 3)", () => {
    const summary = aggregateFeedback([
      { rating: 3, criteriaScores: "{}" },
      { rating: 4, criteriaScores: {} },
    ]);
    expect(summary.count).toBe(2);
    expect(summary.averageRating).toBe(3.5);
    expect(summary.recommendCount).toBe(2);
    expect(summary.perCriteriaAverage).toEqual({});
  });

  it("rounds the mean to 2 decimals ([4,3,3] -> 3.33) and excludes ratings < 3 from recommendCount", () => {
    const summary = aggregateFeedback([
      { rating: 4, criteriaScores: "{}" },
      { rating: 3, criteriaScores: "{}" },
      { rating: 3, criteriaScores: "{}" },
      { rating: 2, criteriaScores: "{}" },
    ]);
    expect(summary.count).toBe(4);
    expect(summary.averageRating).toBe(3);
    expect(summary.recommendCount).toBe(3);

    const three = aggregateFeedback([
      { rating: 4, criteriaScores: "{}" },
      { rating: 3, criteriaScores: "{}" },
      { rating: 3, criteriaScores: "{}" },
    ]);
    expect(three.averageRating).toBe(3.33);
  });

  it("returns null averageRating and zero counts for an empty list", () => {
    const summary = aggregateFeedback([]);
    expect(summary).toEqual({
      count: 0,
      averageRating: null,
      recommendCount: 0,
      perCriteriaAverage: {},
    });
  });

  it("averages each criterion only over the rows that have that key", () => {
    const summary = aggregateFeedback([
      { rating: 3, criteriaScores: { communication: 8 } },
      { rating: 4, criteriaScores: JSON.stringify({ communication: 7, leadership: 4 }) },
      { rating: 2, criteriaScores: { leadership: 5, programming: 10 } },
    ]);
    expect(summary.perCriteriaAverage).toEqual({
      communication: 7.5,
      leadership: 4.5,
      programming: 10,
    });
    // Keys never supplied are absent, not 0
    expect("systemDesign" in summary.perCriteriaAverage).toBe(false);
  });

  it("ignores unknown keys and non-numeric values inside criteriaScores", () => {
    const summary = aggregateFeedback([
      { rating: 3, criteriaScores: JSON.stringify({ communication: 6, bogus: 9, leadership: "high" }) },
    ]);
    expect(summary.perCriteriaAverage).toEqual({ communication: 6 });
  });
});

describe("parseCriteriaScores", () => {
  it("parses a JSON string into a CriteriaScores object", () => {
    expect(parseCriteriaScores('{"communication":7,"systemDesign":3}')).toEqual({
      communication: 7,
      systemDesign: 3,
    });
  });

  it("returns {} for '{}', null, undefined, and invalid JSON", () => {
    expect(parseCriteriaScores("{}")).toEqual({});
    expect(parseCriteriaScores(null)).toEqual({});
    expect(parseCriteriaScores(undefined)).toEqual({});
    expect(parseCriteriaScores("not json")).toEqual({});
    expect(parseCriteriaScores("[1,2]")).toEqual({});
  });

  it("passes through an already-parsed object, dropping unknown keys", () => {
    expect(parseCriteriaScores({ leadership: 5, junk: 1 } as never)).toEqual({ leadership: 5 });
  });
});
