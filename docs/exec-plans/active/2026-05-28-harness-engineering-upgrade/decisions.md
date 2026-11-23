# Decisions Log

执行中产生的重要决策。按时间倒序。

---

## D-004: exec-plans 走轻量补结构，不做 OpenAI 全套 rename (2026-05-28)

**Context**: 项目 `docs/specs/` 是设计文档、`docs/prd/` 是 PRD，但没有 `exec-plans/` 一等工件目录，也没有 handoff artifact 规范。OpenAI 那篇推荐 `docs/{design-docs,exec-plans,product-specs,references,generated}/` 全套结构。

**Options considered**:
- 轻量补结构：保留 specs/prd 命名，新增 exec-plans/、specs/completed/ 等，改 skill 路径
- 激进 rename：specs → design-docs、prd → product-specs，新增 exec-plans/、references/

**Decision**: 轻量补结构 + 全做含归档（specs 完成态归档）。

**Consequences**:
- 优点：无 link breakage、git history 完整、skill 改动小；agent readability 提升集中在结构而非命名
- 缺点：与 OpenAI 推荐命名有出入；未来若加 references/ 与现有 docs 风格略不一致
- 反向 trade-off：若未来发现命名造成 agent 持续误判可再考虑 rename

**References**: OpenAI [harness engineering](https://openai.com/zh-Hans-CN/index/harness-engineering/) §"我们将代码仓库设为记录系统"

---

## D-003: doc-gardening 先做 Pipeline 层，Agent 层延后 (2026-05-28)

**Context**: facts-toolkit 已有 facts_drift / facts_coverage_gap / facts_god_facts 等 MCP 工具，但没有自动调度跑、没有自动开 issue/PR。OpenAI 提到"垃圾回收"对大规模 agent 代码至关重要。

**Options considered**:
- Pipeline 层（A + B + E）：CI cron 跑 facts check --deep / drift / coverage-gap / knip / jscpd
- Agent 层（D + C）：doc-gardening subagent 扫 stale specs；PR comment bot 自动附 facts_impact
- 全做

**Decision**: 只做 Pipeline 层，Agent 层等 Pipeline 跑稳后再评估。

**Consequences**:
- 立刻可见效（每天产 issue / coverage gap 报告）
- 不依赖额外 agent / MCP 设施
- Agent 层延后但有 Pipeline 输出可消费（drift issue / coverage gap 报表）

**References**: OpenAI [harness engineering](https://openai.com/zh-Hans-CN/index/harness-engineering/) §"熵与垃圾收集"

---

## D-002: Architecture boundary lint 只做 Stage 1（D+F+C+E） (2026-05-28)

**Context**: `docs/architecture/layering.md` 写得很详细，但其中很多明文不变量没有被 lint 强制。OpenAI 那篇强调"把品味编码成 lint 规则"。

**Options considered**:
- Stage 1（D+F+C+E）：4 条 `no-restricted-imports`，< 50 行配置
- Stage 1+2（加 B）：B 是 perpetuals UI 内部分层（pages → components → hooks → utils）
- Stage 1+2+3（加 A）：A 是 trade-core DDD 内部分层（Domain ← Application ← Infrastructure），需自定义 lint plugin

**Decision**: 只做 Stage 1。B / A 后续按需。

**Consequences**:
- D（SymbolEntity 垄断）会冻结 30+ 存量违规进 baseline，逐文件渐进消减（已记入 TD-002）
- F / C / E 直接 error（0 违规即时清零）
- UI 内部分层（B）和 DDD 内部分层（A）暂靠人审 + code-reviewer agent
- baseline 机制因新规则重建一次（CI 第一次跑 ~15min）

**References**: `docs/architecture/layering.md` §四 / §六 / §七

---

## D-001: Evaluator 走 Stage 1（触发链闭合），不上 Playwright MCP (2026-05-28)

**Context**: 项目已有 Playwright + POM + fixtures + wallet-mock + 完整 perpetuals e2e（market/conditional/segment/quick/options），但 agent 改完代码不会自动触发对应 e2e。Stop hook 只跑 facts:check，不跑 e2e。这是 Anthropic generator-evaluator loop 在项目里的最大 gap。

**Options considered**:
- A（Stage 1）: 闭合现有 e2e 的触发链（diff → spec 映射 + Stop hook）
- B（Stage 2）: 直接做 Playwright MCP 探索式 evaluator
- A + B 都做

**Decision**: 先做 Stage 1。Stage 2 留给"高风险变更 + Stage 1 漏判频繁"时再做。

**子决策**：
- **环境**: 分层执行（chromium-readonly 默认 + 写路径按需）；避免与开发者本地 / CI 抢余额
- **Mapping 维护**: 手写声明式表 + lint 校验完整覆盖；不走 import-graph 自动推断（会拉出过多 spec 失真）
- **触发模式**: 混合（Stop hook 兜底 + agent 主动召唤 in verification-before-completion skill）+ 30min cache key 降噪 + `<!-- skip-e2e -->` 注释 override
- **失败反馈**: 失败 spec + 第一断言 + console 前 10 行 + trace/screenshot 路径（不输出全量 stdout）

**Consequences**:
- Stage 1 投入 1-2 天，立刻见效
- Stage 2 需要 Playwright MCP + rubric 设计 + 探索 prompt 调优，3-5 天
- Stage 2 复用 Stage 1 的 affected-map 作为探索范围限定输入

**References**:
- Anthropic [harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps) §"Frontend design: making subjective quality gradable"
- Anthropic 文章原话："find the simplest solution possible, and only increase complexity when needed"
