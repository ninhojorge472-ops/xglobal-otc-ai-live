const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const window = {};
vm.runInNewContext(fs.readFileSync("web/candle-time.js", "utf8"), { window });
const clock = window.TitanCandleTime;

test("supports exactly the five UI candle intervals", () => {
  assert.deepEqual(Array.from(clock.supportedMinutes).sort((a, b) => a - b), [1, 5, 15, 30, 60]);
});

test("assigns timestamps to epoch-aligned candle buckets", () => {
  const boundary = Date.UTC(2026, 11, 15, 12, 0, 0);
  for (const minutes of [1, 5, 15, 30, 60]) {
    const interval = minutes * 60_000;
    assert.equal(clock.bucketStart(boundary + interval - 1, minutes), boundary);
    assert.equal(clock.bucketStart(boundary + interval, minutes), boundary + interval);
  }
});

test("does not close a candle before its full interval has elapsed", () => {
  const start = Date.UTC(2026, 11, 15, 12, 0, 0);
  for (const minutes of [1, 5, 15, 30, 60]) {
    const closeAt = start + minutes * 60_000;
    assert.equal(clock.isClosed(start, minutes, closeAt - 1), false);
    assert.equal(clock.isClosed(start, minutes, closeAt), true);
    assert.equal(clock.isClosed(start, minutes, closeAt + 1), true);
  }
});

test("schedules the earliest future close and ignores elapsed buckets", () => {
  const now = Date.UTC(2026, 11, 15, 12, 2, 0);
  assert.equal(clock.nextCloseAt([now - 120_000, now - 60_000, now], 5, now), now + 180_000);
  assert.equal(clock.nextCloseAt([now - 120_000, now - 60_000], 1, now), Infinity);
});

test("rejects unsupported intervals and invalid timestamps", () => {
  assert.throws(() => clock.intervalMs(2), /Unsupported/);
  assert.throws(() => clock.bucketStart(NaN, 1), /timestamp/);
  assert.throws(() => clock.isClosed(0, 1, Infinity), /finite/);
});
