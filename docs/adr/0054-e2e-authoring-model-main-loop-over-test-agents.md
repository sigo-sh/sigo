---
status: accepted
date: 2026-07-03
supersedes: []
amends:
  - 0050-e2e-two-tier-deterministic-network-mock-and-live-testnet
superseded_by: []
amended_by: []
codified_in: []
---

# e2e 作者模型：主循环 authored + agent-browser 现验，退役官方 test-agents 三段循环

🔴 **2026-09-17 补注（工具名失效，原则不变）**：本文通篇的 `agent-browser` 已随 [ADR-0133](./0133-ego-browser-replaces-agent-browser-single-browser-driver.md) 退役，浏览器驱动改走 **ego-browser**（用法见 `sigla-browser` skill）。**本 ADR 的决策本身不受影响**——「写进 spec 的 selector 必须在跑起来的 app 上现验存在」这条纪律与用哪个浏览器无关，失效的只是工具名。操作载体（`apps/web/e2e/README.md`、`e2e` skill、`seed.spec.ts` docblock）已同批更新。

## Status

accepted（2026-07-03 `/grill-with-docs` 会话定案）。**部分 supersede [ADR-0050](./0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md)**：只推翻其「test-agents 为确定性层主消费者」的**作者模型 framing**；ADR-0050 的**确定性两层架构 + 录制 fixture 地基原样保留、不受影响**。

## 背景

ADR-0050 重建 e2e 时的标题级洞察是「先给 test-agents（planner/generator/healer + `playwright-test` MCP）一个确定性目标，让它真正能生成/自愈」。据此仓库装了三个 `.claude/agents/playwright-test-*`（官方 `init-agents --loop=claude` 产物 + 手工注入 Sigla 约定）、`.mcp.json` 挂 `run-test-mcp-server`、`seed.spec.ts` 作 generator 克隆种子。

半年实践的实证信号：

- **零 planner 产出**——`specs/` 下无一份官方 planner 该产的 markdown 测试计划。
- **spec 全人手精写**——现存 spec 带中文回归背景注释、点名 ADR-0050 的具体 prod bug、用项目自己的 `scenarios`/`hlMock` fixture（例：`chart-position-render.spec.ts` 测「全仓 `liquidationPx=null` 崩 TradingView overlay → 整页白屏」）。这不是 generator 的机械产出。
- **种子占位符从未被消费**——`seed.spec.ts` 里 `// generate code here.` 一直躺着。

即：这套 AI infra「接入了但没拉磨」。

## 决策

**退役官方 test-agents 三段循环，e2e 由主循环（Claude Code）authored。**

- **删** 三个 `.claude/agents/playwright-test-*.md` + 摘 `.mcp.json` 的 `playwright-test` MCP + 两处 `settings.local.json` 的相关条目。
- **e2e 作者工作流**（`apps/web/e2e/README.md` 承载）：主循环克隆 `seed.spec.ts` 起手（天然继承 hlMock + DEV_AUTO_AUTH）→ `test.use({ hlMock })` / `scenarios.*()` 造场景 → **写进 spec 的 `getByTestId`/`getByRole` 必须用 `agent-browser` 在跑起来的确定性 app 上现验存在** → `pnpm e2e` 跑绿。
- **保留** ADR-0050 的确定性两层、录制 fixture、`seed.spec.ts`（重定位为「主循环手写模板」而非「generator 种子」）。

## 理由

AI 时代 e2e 不是「一律手写」也不是「一律生成」，真正的轴是**机械广度 vs 高上下文深度**：

| | 官方 test-agents 循环擅长 | 主循环 authored 擅长 |
|---|---|---|
| 场景 | 大量相似 CRUD/表单/导航，快速铺广覆盖 | 少而精的领域回归，编码协议/领域知识 |
| 「真相」在哪 | **活 DOM 里**，点一点就能发现 | **HL 协议语义 + 录制 fixture + calculator** 里，点 UI 发现不了 |
| 自愈 | UI 频繁漂移、locator 海量时 healer 划算 | testId 词汇小而稳，主循环自己 debug 更快 |

Sigla 坐在右列，且有两条硬约束把左列顶回去：

1. **e2e 是确定性网络 mock 谐振腔（ADR-0050），非活 app 探索**。planner 的超能力是爬活 app 发现流程，但 Sigla 的真相不在渲染出的 DOM——在 HL 语义 + `hlMock` 录制帧 + domain calculator。planner 在 mock app 上只能产浅层 UI 冒烟计划，发现不了值钱的领域场景。
2. **最高价值的 e2e 是潜伏领域 bug 的回归，不是「按钮能点」**。这类测试要靠注入特定录制 fixture + 知道故障模式才写得出，只能从领域知识 authored。

而 generator 的 grounding 优势（活验 selector）在本仓部分冗余：主循环 + `agent-browser` 已能在活的 mock app 上确认 testId；且 spec 刻意用极小稳定的 testId 词汇，locator 漂移面本就小。三段 MCP-agent 是**多余的一跳**。

**采纳原则、丢掉机器**：保留 generator「selector 必须在活页面验证过」这条好纪律，由主循环用 agent-browser 现验完成，而非养一个 MCP agent。

## 后果

- **正**：AI infra 收敛（少三个 agent + 一个 MCP + 一份自相矛盾的入口文档）；e2e 作者路径单一清晰；ADR-0050 的确定性谐振腔理由（CI 快/并行/无 secret/无第三方依赖 → 稳定回归门）独立成立、不因此动摇。
- **负 / 权衡**：放弃官方 healer 的自动修——但本仓 testId 词汇小、套件小（~8 spec），主循环手工 debug 成本低于养 MCP。将来若套件长成「大量机械 CRUD 覆盖」形态，可重评本决策、按 `init-agents` 重新接入。
- **不触碰**：`agent-browser`（复现/观察，ADR-0038）、确定性/Live 两层（ADR-0050）、`@playwright/test` 本体与 `playwright.config.ts`。

## 备选

- **维持现状（装了不用）**：留一套 dead infra + 一份把 test-agents 当主消费者的自相矛盾 ADR-0050。否——违反「agent 能力须配发现入口 / 别留 dead infra」。
- **认真投官方三段循环**：先补 planner 实跑、验其对 mock app + 领域场景的产出质量再定。否——上表两条硬约束是结构性的，投入产出比在本仓形态下不成立。
