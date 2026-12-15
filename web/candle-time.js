(function attachTitanCandleTime(root) {
  "use strict";
  const supportedMinutes = new Set([1, 5, 15, 30, 60]);

  function intervalMs(minutes) {
    if (!supportedMinutes.has(Number(minutes))) {
      throw new RangeError("Unsupported candle timeframe");
    }
    return Number(minutes) * 60_000;
  }

  function bucketStart(timestamp, minutes) {
    const interval = intervalMs(minutes);
    const time = Number(timestamp);
    if (!Number.isFinite(time) || time <= 0) {
      throw new TypeError("Candle timestamp must be a positive finite millisecond value");
    }
    return Math.floor(time / interval) * interval;
  }

  function isClosed(start, minutes, now) {
    const interval = intervalMs(minutes);
    const candleStart = Number(start);
    const currentTime = Number(now);
    if (!Number.isFinite(candleStart) || !Number.isFinite(currentTime)) {
      throw new TypeError("Candle boundary and current time must be finite");
    }
    return candleStart + interval <= currentTime;
  }

  function nextCloseAt(starts, minutes, now) {
    const interval = intervalMs(minutes);
    const currentTime = Number(now);
    if (!Number.isFinite(currentTime)) throw new TypeError("Current time must be finite");
    let next = Infinity;
    for (const start of starts) {
      const closeAt = Number(start) + interval;
      if (Number.isFinite(closeAt) && closeAt > currentTime && closeAt < next) next = closeAt;
    }
    return next;
  }

  root.TitanCandleTime = Object.freeze({ supportedMinutes, intervalMs, bucketStart, isClosed, nextCloseAt });
})(typeof window !== "undefined" ? window : globalThis);
