import assert from "node:assert";
import { Orchestrator, ScopeAgent, validateItem } from "./src/agents.js";

const SAMPLE = "We must build an online booking page for our studio. " +
  "Customers pay with WeChat payment. The homepage design should feel warm and minimal. " +
  "We need a dashboard with booking reports. Optional: a loyalty points feature later.";

let n = 0; const t = (name, fn) => { fn(); console.log("ok -", name); n++; };

t("end-to-end run produces scoped, planned, verified pack", () => {
  const r = new Orchestrator().run(SAMPLE, { approved: true });
  assert.equal(r.scope.items.length, 5);
  assert.ok(r.scope.items.every(validateItem));
  assert.ok(r.verdict.ok);
  assert.match(r.pack.markdown, /Client Brief Confirmation/);
  assert.deepEqual(r.trace.map(x => x.agent),
    ["Intake", "Scope", "Planner", "Verifier", "Risk", "Export"]);
});

t("approval gate blocks export until approved", () => {
  const r = new Orchestrator().run(SAMPLE);
  assert.equal(r.pack.status, "awaiting-approval");
  assert.equal(r.pack.markdown, null);
});

t("risk agent flags missing budget/deadline/acceptance", () => {
  const r = new Orchestrator().run(SAMPLE);
  const fields = r.risk.missing.map(m => m.field);
  assert.ok(fields.includes("budget") && fields.includes("deadline") && fields.includes("acceptance"));
});

t("broken LLM classifier falls back to rules", () => {
  const r = new Orchestrator({ llmClassify: () => ({ nope: true }) }).run(SAMPLE);
  assert.equal(r.scope.source, "rules");
  assert.ok(r.verdict.ok);
});

t("categories classify integration and design", () => {
  assert.equal(ScopeAgent.classify("Pay with Stripe payment").category, "Integration");
  assert.equal(ScopeAgent.classify("Homepage design, warm colors").category, "Design");
});

t("empty brief is rejected, not silently shipped", () => {
  assert.throws(() => new Orchestrator().run("  "), /empty brief/);
});

console.log(`\n${n} tests passed`);
