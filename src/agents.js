// BriefFleet core: a deterministic multi-agent pipeline for turning a vague
// client brief into a scoped, risk-checked, approval-gated confirmation pack.
// Zero dependencies; runs identically in the browser and in Node (tests).
// An optional LLM adapter can replace ScopeAgent.classify — its output is
// schema-validated and falls back to the rule engine on any failure.

export const CATEGORIES = ["Feature", "Design", "Data", "Integration", "Constraint"];
export const STATES = ["intake", "scope", "risk", "plan", "verify", "export", "done"];

const SIGNALS = [
  ["Design", /logo|brand|color|colour|ui|ux|layout|page design|视觉|界面|配色|品牌|首页设计/i],
  ["Data", /database|report|dashboard|analytics|export data|import|数据|报表|看板|导入|导出/i],
  ["Integration", /api|payment|wechat|alipay|stripe|login|sso|third.party|支付|登录|对接|接口|第三方/i],
  ["Constraint", /deadline|budget|must|security|compliance|performance|截止|预算|必须|安全|合规|性能/i],
  ["Feature", /.*/],
];

export function validateItem(x) {
  return x && typeof x.text === "string" && x.text.length > 0 &&
    CATEGORIES.includes(x.category) && ["P0", "P1", "P2"].includes(x.priority);
}

export const IntakeAgent = {
  name: "Intake",
  run(raw) {
    const text = String(raw || "").replace(/\s+/g, " ").trim();
    if (!text) throw new Error("empty brief");
    const sentences = text.split(/(?<=[.!?。！？;；])\s*/).map(s => s.trim()).filter(s => s.length > 2);
    const lang = /[\u4e00-\u9fff]/.test(text) ? "zh" : "en";
    return { text, sentences: sentences.length ? sentences : [text], lang };
  },
};

export const ScopeAgent = {
  name: "Scope",
  classify(sentence) {
    const [category] = SIGNALS.find(([_, re]) => re.test(sentence));
    const priority = /must|core|critical|必须|核心|一定要/i.test(sentence) ? "P0"
      : /nice|later|optional|以后|可选|有空/i.test(sentence) ? "P2" : "P1";
    return { text: sentence, category, priority };
  },
  run(intake, llmClassify = null) {
    let items, source = "rules";
    if (llmClassify) {
      try {
        items = intake.sentences.map(s => llmClassify(s));
        if (!items.every(validateItem)) throw new Error("schema");
        source = "llm";
      } catch { items = null; }
    }
    if (!items) items = intake.sentences.map(s => this.classify(s));
    return { items, source };
  },
};

const REQUIRED = [
  ["budget", /budget|¥|\$|元|预算|报价/i, "What is the budget range?"],
  ["deadline", /deadline|by \w+|before|截止|交付时间|上线时间/i, "What is the target launch date?"],
  ["acceptance", /acceptance|success criteria|验收|成功标准/i, "How will acceptance be judged?"],
  ["data source", /data source|existing system|数据源|现有系统/i, "Where does the data come from?"],
];

export const RiskAgent = {
  name: "Risk",
  run(intake, scope) {
    const missing = REQUIRED.filter(([_, re]) => !re.test(intake.text))
      .map(([field, __, question]) => ({ field, question }));
    const flags = [];
    if (/asap|urgent|尽快|马上/i.test(intake.text)) flags.push("Urgency without a date — pin the deadline before quoting.");
    if (scope.items.filter(i => i.priority === "P0").length > 4) flags.push("More than 4 P0 items — scope-creep risk, force a ranking.");
    if (!scope.items.some(i => i.category === "Constraint")) flags.push("No constraints stated — confirm platform, security and performance limits.");
    return { missing, flags };
  },
};

export const PlannerAgent = {
  name: "Planner",
  run(scope) {
    const by = p => scope.items.filter(i => i.priority === p);
    const milestones = [
      { name: "M1 · Core scope", items: by("P0").map(i => i.text), acceptance: "Every P0 item demonstrable end-to-end" },
      { name: "M2 · Full scope", items: by("P1").map(i => i.text), acceptance: "Every P1 item passes its checklist line" },
      { name: "M3 · Polish", items: by("P2").map(i => i.text), acceptance: "P2 items shipped or explicitly deferred in writing" },
    ].filter(m => m.items.length);
    const base = scope.items.length;
    const quote = { low: base * 800, high: base * 1600, currency: "CNY", note: "Rule-table estimate; confirm after risk questions are answered." };
    return { milestones, quote };
  },
};

export const VerifierAgent = {
  name: "Verifier",
  run(scope, plan) {
    const problems = [];
    if (!scope.items.every(validateItem)) problems.push("unclassified item");
    const planned = plan.milestones.flatMap(m => m.items);
    for (const i of scope.items) if (!planned.includes(i.text)) problems.push(`unplanned: ${i.text}`);
    for (const m of plan.milestones) if (!m.acceptance) problems.push(`no acceptance: ${m.name}`);
    return { ok: problems.length === 0, problems };
  },
};

export const ExportAgent = {
  name: "Export",
  run({ scope, risk, plan }, approved) {
    if (!approved) return { status: "awaiting-approval", markdown: null };
    const lines = ["# Client Brief Confirmation", "", "## Scope"];
    for (const c of CATEGORIES) {
      const items = scope.items.filter(i => i.category === c);
      if (items.length) lines.push(`### ${c}`, ...items.map(i => `- [${i.priority}] ${i.text}`), "");
    }
    lines.push("## Open questions", ...risk.missing.map(m => `- ${m.question}`), "",
      "## Milestones", ...plan.milestones.map(m => `- **${m.name}** — ${m.acceptance}`), "",
      `## Estimate`, `${plan.quote.low}–${plan.quote.high} ${plan.quote.currency}. ${plan.quote.note}`);
    return { status: "approved", markdown: lines.join("\n") };
  },
};

export class Orchestrator {
  constructor({ llmClassify = null, maxRetries = 2, onTrace = null } = {}) {
    this.llmClassify = llmClassify; this.maxRetries = maxRetries; this.onTrace = onTrace;
    this.trace = []; this.state = "idle";
  }
  step(agent, fn, summarize) {
    const t0 = Date.now();
    try {
      const out = fn();
      const entry = { agent, state: this.state, ms: Date.now() - t0, ok: true, summary: summarize(out) };
      this.trace.push(entry); this.onTrace?.(entry);
      return out;
    } catch (e) {
      const entry = { agent, state: this.state, ms: Date.now() - t0, ok: false, summary: String(e.message || e) };
      this.trace.push(entry); this.onTrace?.(entry);
      throw e;
    }
  }
  run(raw, { approved = false } = {}) {
    this.trace = [];
    this.state = "intake";
    const intake = this.step("Intake", () => IntakeAgent.run(raw),
      o => `${o.sentences.length} sentences · lang=${o.lang}`);
    let scope, plan, verdict, attempt = 0;
    do {
      attempt++;
      this.state = "scope";
      scope = this.step("Scope", () => ScopeAgent.run(intake, attempt === 1 ? this.llmClassify : null),
        o => `${o.items.length} items via ${o.source}${attempt > 1 ? ` (retry ${attempt - 1})` : ""}`);
      this.state = "plan";
      plan = this.step("Planner", () => PlannerAgent.run(scope),
        o => `${o.milestones.length} milestones · ${o.quote.low}–${o.quote.high} ${o.quote.currency}`);
      this.state = "verify";
      verdict = this.step("Verifier", () => VerifierAgent.run(scope, plan),
        o => o.ok ? "consistent" : o.problems.join("; "));
    } while (!verdict.ok && attempt <= this.maxRetries);
    if (!verdict.ok) throw new Error("verification failed: " + verdict.problems.join("; "));
    this.state = "risk";
    const risk = this.step("Risk", () => RiskAgent.run(intake, scope),
      o => `${o.missing.length} missing fields · ${o.flags.length} flags`);
    this.state = "export";
    const pack = this.step("Export", () => ExportAgent.run({ scope, risk, plan }, approved),
      o => o.status);
    this.state = "done";
    return { intake, scope, risk, plan, verdict, pack, trace: this.trace };
  }
}
