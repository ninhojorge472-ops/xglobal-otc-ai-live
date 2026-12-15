#!/usr/bin/env node
/**
 * Static fail-closed release audit. This does not approve production.
 * It verifies that the repository still blocks real orders while evidence
 * collection, PAPER persistence, and independent certification are incomplete.
 */
import fs from "node:fs";

const worker = fs.readFileSync("backend/cloudflare/src/index.js", "utf8");
const wrangler = fs.readFileSync("backend/cloudflare/wrangler.toml", "utf8");
const gates = fs.readFileSync("docs/RELEASE_GATES.md", "utf8");
const failures = [];

if (!/signal:\s*"AGUARDAR"/.test(worker)) failures.push("signal endpoint is no longer fail-closed AGUARDAR");
if (!/certified:\s*false/.test(worker)) failures.push("signal endpoint certification flag is not false");
if (!/real_orders:\s*0/.test(worker)) failures.push("Worker does not explicitly report real_orders=0");
if (/\[\[d1_databases\]\]/.test(wrangler)) failures.push("D1 binding appeared without a reviewed provisioning/capacity gate");
if (/url\.pathname\s*===?\s*["'`][^"'`]*(?:\/orders?|\/execute|\/trade)(?:["'`?]|$)/i.test(worker)) {
  failures.push("potential order/trade/execute HTTP route detected");
}
if (!/no fixed 80% hit-rate threshold/i.test(gates) || !/independent/i.test(gates)) {
  failures.push("release gates must document pre-registered statistical criteria and independent review");
}
if (!/PAPER_ONLY/.test(gates) || !/LIVE_EXECUTION/.test(gates)) {
  failures.push("release governance invariants missing from release gates");
}

const report = {
  audit: "STATIC_FAIL_CLOSED_RELEASE_AUDIT",
  safety_invariants_intact: failures.length === 0,
  production_release_ready: false,
  reasons: [
    "No isolated persistent PAPER database is provisioned or bound.",
    "No real preregistered OOS PAPER signals or settlements are connected.",
    "No independent statistical review of untouched OOS results exists.",
    "No independent production approval or explicit release authorization exists."
  ],
  failures
};
console.log(JSON.stringify(report, null, 2));
if (failures.length) process.exit(1);
