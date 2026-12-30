# BriefFleet — Multi-Agent Client Brief Operations

Six cooperating agents turn a vague client brief into a scoped, risk-checked,
approval-gated confirmation pack — the document that stops "that's not what I
asked for" disputes before a project starts.

## Agents

| Agent | Job | Failure strategy |
|---|---|---|
| Intake | Normalize text, split sentences, detect language | Rejects empty briefs loudly |
| Scope | Classify each sentence (Feature/Design/Data/Integration/Constraint) + priority | Optional LLM classifier, schema-validated, falls back to rules |
| Planner | Milestones M1–M3 with acceptance lines + rule-table estimate | — |
| Verifier | Cross-checks scope ↔ plan consistency | Sends work back to Scope, max 2 retries, all traced |
| Risk | Finds missing budget/deadline/acceptance/data-source, flags scope creep | — |
| Export | Renders the Markdown confirmation pack | **Approval gate:** refuses to release before a human approves |

The Orchestrator drives an explicit state machine
(`intake → scope → plan → verify → risk → export → done`) and records a trace
entry per agent: state, latency, outcome, summary. The UI replays the trace
live; the same core runs in Node for tests.

## Run

```bash
node test.mjs          # 6 tests, zero dependencies
npx serve .            # or any static server; open index.html
```

Deploy: any static host (GitHub Pages / Netlify / Vercel) — no build step,
no API keys, works offline. State of the last run is kept in localStorage.

## Design choices

- **Deterministic core, optional LLM.** Judges and clients can reproduce every
  run; an LLM adapter may replace classification but its output must pass the
  same schema or the rule engine takes over.
- **Guardrail as a feature.** The approval gate is enforced in the Export
  agent, not in UI convention — calling the pipeline without `approved: true`
  returns `awaiting-approval` and no document.
- **Honest reuse disclosure.** BriefFleet's multi-agent orchestration layer,
  trace, verifier loop and approval gate are new for this hackathon; the
  five-category scoping idea is carried over from the author's earlier
  single-engine BriefBoard prototype.
