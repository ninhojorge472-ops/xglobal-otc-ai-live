import test from "node:test";
import assert from "node:assert/strict";
import { inverseNormalCdf, wilsonLowerBound } from "../scripts/statistics.mjs";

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
