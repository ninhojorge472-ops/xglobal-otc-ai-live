import test from "node:test";
import assert from "node:assert/strict";
import { assertSequentialSettlements, inverseNormalCdf, wilsonLowerBound } from "../scripts/statistics.mjs";

test("inverse normal quantiles match standard reference points", () => {
  assert.ok(Math.abs(inverseNormalCdf(0.5)) < 1e-12);
  assert.ok(Math.abs(inverseNormalCdf(0.975) - 1.95996398454) < 1e-8);
  assert.ok(Math.abs(inverseNormalCdf(0.95) - 1.64485362695) < 1e-8);
  assert.ok(Math.abs(inverseNormalCdf(0.025) + 1.95996398454) < 1e-8);
});

test("inverse normal rejects probabilities outside the open unit interval", () => {
  for (const p of [0, 1, -0.1, 1.1, NaN]) {
    assert.throws(() => inverseNormalCdf(p), RangeError);
  }
});

test("Wilson lower bound is bounded and tightens with larger samples at fixed rate", () => {
  const z = inverseNormalCdf(0.95);
  const small = wilsonLowerBound(80, 100, z);
  const large = wilsonLowerBound(800, 1000, z);
  assert.ok(small > 0 && small < 0.8);
  assert.ok(large > small);
  assert.ok(large < 0.8);
  assert.equal(wilsonLowerBound(0, 0, z), null);
});

test("Bonferroni family size makes the one-sided confidence bound more conservative", () => {
  const ordinary = wilsonLowerBound(90, 100, inverseNormalCdf(0.95));
  const adjusted = wilsonLowerBound(90, 100, inverseNormalCdf(1 - 0.05 / 10));
  assert.ok(adjusted < ordinary);
});

test("Wilson rejects invalid counts and quantiles", () => {
  assert.throws(() => wilsonLowerBound(5, 4, 1.96), RangeError);
  assert.throws(() => wilsonLowerBound(-1, 4, 1.96), RangeError);
  assert.throws(() => wilsonLowerBound(1, 4, 0), RangeError);
});

test("sequential OOS observations are accepted only after prior settlement", () => {
  const rows = [
    { prediction_time_ms: 100, settled_time_ms: 200, group: "A" },
    { prediction_time_ms: 201, settled_time_ms: 300, group: "A" },
    { prediction_time_ms: 150, settled_time_ms: 250, group: "B" },
  ];
  assert.equal(assertSequentialSettlements(rows, row => row.group), true);
});

test("overlapping or unresolved OOS observations in one hypothesis are rejected", () => {
  const rows = [
    { prediction_time_ms: 100, settled_time_ms: 250, group: "A" },
    { prediction_time_ms: 200, settled_time_ms: 300, group: "A" },
  ];
  assert.throws(
    () => assertSequentialSettlements(rows, row => row.group),
    /Overlapping or unresolved observations/
  );
});

test("Brier score and skill use a fixed pre-OOS reference probability", async () => {
  const { brierScore, brierSkillScore } = await import("../scripts/statistics.mjs");
  const outcomes = [1, 0, 1, 1];
  const model = brierScore([0.8, 0.2, 0.7, 0.6], outcomes);
  const baseline = brierScore([0.5, 0.5, 0.5, 0.5], outcomes);
  assert.ok(model < baseline);
  assert.ok(brierSkillScore(model, baseline) > 0);
  assert.equal(brierSkillScore(0.2, 0), null);
});

test("Brier metrics reject invalid probabilities, labels, and mismatched arrays", async () => {
  const { brierScore } = await import("../scripts/statistics.mjs");
  assert.throws(() => brierScore([], []), RangeError);
  assert.throws(() => brierScore([0.5], []), RangeError);
  assert.throws(() => brierScore([1.1], [1]), RangeError);
  assert.throws(() => brierScore([0.5], [2]), RangeError);
});


test("minimum accuracy screen requires both observed rate and adjusted lower bound >= 80%", async () => {
  const { passesMinimumAccuracy } = await import("../scripts/statistics.mjs");
  assert.equal(passesMinimumAccuracy(0.82, 0.80), true);
  assert.equal(passesMinimumAccuracy(0.79, 0.85), false);
  assert.equal(passesMinimumAccuracy(0.90, 0.79), false);
  assert.equal(passesMinimumAccuracy(null, null), false);
  assert.throws(() => passesMinimumAccuracy(0.9, 0.9, 1), RangeError);
});
