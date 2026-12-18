// TITAN VISION AI — verifiable local PAPER evaluation history and daily scoreboard.
// Append-only log in localStorage keyed by BRT (America/Sao_Paulo) day.
// It records only decisions actually produced by the app (currently always
// AGUARDAR). It never records or invents wins, losses or paper settlements.
(function attachTitanPaperHistory(root) {
  "use strict";

  const KEY_PREFIX = "titan-vision-ai:paper-history:v1:";
  const MAX_ENTRIES_PER_DAY = 2000;
  const BRT = "America/Sao_Paulo";

  function brtDay(timestamp) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: BRT, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(Number(timestamp)));
    const get = (type) => parts.find((p) => p.type === type)?.value;
    return get("year") + "-" + get("month") + "-" + get("day");
  }

  function storageKey(day) { return KEY_PREFIX + day; }

  function readDay(storage, day) {
    if (!storage) return { entries: [], error: "STORAGE_INDISPONIVEL" };
    let raw;
    try { raw = storage.getItem(storageKey(day)); } catch { return { entries: [], error: "STORAGE_INDISPONIVEL" }; }
    if (raw === null || raw === undefined) return { entries: [], error: null };
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { entries: [], error: "HISTORICO_CORROMPIDO" };
      return { entries: parsed.filter((e) => e && typeof e === "object"), error: null };
    } catch {
      return { entries: [], error: "HISTORICO_CORROMPIDO" };
    }
  }

  // Appends one evaluation. Existing entries are never modified or removed.
  // If the stored day is unreadable, nothing is overwritten.
  function appendEvaluation(storage, entry) {
    const at = Number(entry?.at);
    if (!Number.isFinite(at) || at <= 0) return { ok: false, error: "TIMESTAMP_INVALIDO" };
    const day = brtDay(at);
    const current = readDay(storage, day);
    if (current.error) return { ok: false, error: current.error, day };
    const last = current.entries[current.entries.length - 1];
    const record = {
      seq: current.entries.length + 1,
      at,
      at_iso: new Date(at).toISOString(),
      day_brt: day,
      asset: String(entry.asset || "—"),
      timeframe: String(entry.timeframe || "—"),
      decision: String(entry.decision || "AGUARDAR"),
      connection: String(entry.connection || "—"),
      tick_age_ms: Number.isFinite(entry.tickAgeMs) ? Math.round(entry.tickAgeMs) : null,
      justification: String(entry.justification || ""),
      trigger: String(entry.trigger || ""),
      mode: "LOCAL_PAPER_HISTORY",
    };
    // Skip exact duplicates of the previous state to keep the log verifiable but compact.
    if (last && last.asset === record.asset && last.timeframe === record.timeframe &&
        last.decision === record.decision && last.connection === record.connection &&
        last.justification === record.justification) {
      return { ok: true, appended: false, day, entries: current.entries };
    }
    if (current.entries.length >= MAX_ENTRIES_PER_DAY) {
      return { ok: false, error: "LIMITE_DIARIO_ATINGIDO", day, entries: current.entries };
    }
    const next = current.entries.concat([record]);
    try { storage.setItem(storageKey(day), JSON.stringify(next)); } catch { return { ok: false, error: "STORAGE_ESCRITA_FALHOU", day }; }
    return { ok: true, appended: true, day, entries: next };
  }

  // Scoreboard separation. Confirmed/pending PAPER outcomes come only from a
  // verified settlement source; this local log holds none, so they stay 0
  // unless such a source is provided explicitly.
  function scoreboard(entries, settlements) {
    const list = Array.isArray(entries) ? entries : [];
    const settled = Array.isArray(settlements) ? settlements : [];
    const confirmed = { win: 0, loss: 0, tie: 0, total: 0 };
    let pending = 0;
    for (const s of settled) {
      const result = String(s?.result || "").toUpperCase();
      if (result === "WIN") confirmed.win += 1;
      else if (result === "LOSS") confirmed.loss += 1;
      else if (result === "TIE") confirmed.tie += 1;
      else if (result === "PENDING" || result === "OPEN") pending += 1;
    }
    confirmed.total = confirmed.win + confirmed.loss + confirmed.tie;
    const blocked = list.filter((e) => String(e?.decision || "").toUpperCase() === "AGUARDAR").length;
    const stale = list.filter((e) => String(e?.decision || "").toUpperCase() === "AGUARDAR" &&
      /ANTIGOS|OFFLINE|BLOQUEADO|ERRO|SEM TICKS|ACK AUSENTE/i.test(String(e?.connection || ""))).length;
    return {
      confirmed,
      pending,
      blocked_hold: blocked,
      blocked_hold_stale_or_offline: stale,
      evaluations: list.length,
    };
  }

  root.TitanPaperHistory = Object.freeze({ KEY_PREFIX, brtDay, storageKey, readDay, appendEvaluation, scoreboard });
})(typeof window !== "undefined" ? window : globalThis);
