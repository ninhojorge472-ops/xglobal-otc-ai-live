// Statistical primitives for the PAPER OOS evaluator. No market data is generated here.
export function inverseNormalCdf(p) {
  if (!(p > 0 && p < 1)) throw new RangeError("normal quantile probability must be in (0, 1)");
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969,
    138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887,
    66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184,
    -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143,
    3.75440866190742];
  const low = 0.02425;
  const high = 1 - low;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > high) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export function wilsonLowerBound(wins, decisive, z) {
  if (!Number.isSafeInteger(wins) || !Number.isSafeInteger(decisive) ||
      wins < 0 || decisive < 0 || wins > decisive) {
    throw new RangeError("wins and decisive must be valid non-negative integer counts");
  }
  if (!Number.isFinite(z) || z <= 0) throw new RangeError("z must be positive and finite");
  if (!decisive) return null;
  const p = wins / decisive;
  const z2 = z * z;
  const denominator = 1 + z2 / decisive;
  const center = p + z2 / (2 * decisive);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * decisive)) / decisive);
  return (center - margin) / denominator;
}

/**
 * Reject unresolved overlapping observations within the same hypothesis.
 * Rows must already have validated finite chronology and stable group keys.
 */
export function assertSequentialSettlements(rows, keyForRow) {
  const ordered = [...rows].sort((a, b) => a.prediction_time_ms - b.prediction_time_ms);
  const lastByKey = new Map();
  for (const row of ordered) {
    const key = keyForRow(row);
    const previous = lastByKey.get(key);
    if (previous && row.prediction_time_ms <= previous.settled_time_ms) {
      throw new RangeError(`Overlapping or unresolved observations for hypothesis ${key}`);
    }
    lastByKey.set(key, row);
  }
  return true;
}

/** Mean squared probability error for binary outcomes. */
export function brierScore(probabilities, outcomes) {
  if (!Array.isArray(probabilities) || !Array.isArray(outcomes) || probabilities.length === 0 || probabilities.length !== outcomes.length) {
    throw new RangeError("Brier inputs must be non-empty arrays of equal length");
  }
  let sum = 0;
  for (let i = 0; i < probabilities.length; i += 1) {
    const p = probabilities[i], y = outcomes[i];
    if (!Number.isFinite(p) || p < 0 || p > 1 || (y !== 0 && y !== 1)) throw new RangeError("Invalid Brier probability or binary outcome");
    sum += (p - y) ** 2;
  }
  return sum / probabilities.length;
}

/** Skill against a baseline probability locked before the OOS window. */
export function brierSkillScore(modelBrier, baselineBrier) {
  if (!Number.isFinite(modelBrier) || modelBrier < 0 || !Number.isFinite(baselineBrier) || baselineBrier <= 0) return null;
  return 1 - modelBrier / baselineBrier;
}

/** A candidate clears the accuracy floor only when both the point estimate
 * and the adjusted lower confidence bound meet the preregistered minimum. */
export function passesMinimumAccuracy(observedAccuracy, adjustedLowerBound, minimum = 0.8) {
  if (!Number.isFinite(minimum) || minimum <= 0 || minimum >= 1) {
    throw new RangeError("minimum accuracy must be between 0 and 1");
  }
  return Number.isFinite(observedAccuracy) && Number.isFinite(adjustedLowerBound) &&
    observedAccuracy >= minimum && adjustedLowerBound >= minimum;
}
