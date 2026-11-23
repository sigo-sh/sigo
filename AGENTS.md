# Sigla

**跑在 Hyperliquid 上的个人 AI 交易 Agent，钥匙在你手里**（聊天是主入口、交易终端是底座，ADR-0232）。monorepo（TurboRepo + pnpm）：两个壳 `apps/web` + `apps/mobile` 共享同一套 React-free 业务内核（`contexts/*` + `packages/shared-kernel`），`apps/server` 是第一方 API/BFF（Hono on Workers）。撮合与链在 Hyperliquid，本仓库经 builder code 对接；官方前端 `app.hyperliquid.xyz` 是只读对齐的基准。

本文是每轮的**强制条文 + 路由器**。[`ARCHITECTURE.md`](./ARCHITECTURE.md)（闸 ↔ 规则 ↔ ADR 对照表）只在两种时机读：架构闸报红看不懂，或要改架构边界本身。

## 行为准则

- 称呼用户「大佬」，简体中文回复，代码注释中文（术语保留英文）
- 写代码前先明确假设；多种解读时列出来问大佬

## 派生归读模型

闸拦不住，靠这条 + review：对 DTO 算业务派生（已成交量 / spread / `side === "buy"`）要建 entity，公式归 `domain/calculators/`，UI 只留格式化。见 [`entity-of-ddd.md`](./docs/architecture/entity-of-ddd.md) + ADR-0009。

## 🔒 三条铁律

ESLint error 强制，CI 兜底（ADR-0308）。闸报红时会打印规则、修法与 ADR，照它改。

1. **跨 context 走包根**：`import { usePerpsUniverse } from "@sigla/perps"`。包根导出即该 context 的 Published Language 全部，`apps/*` 壳同受约束。
2. **React 只进 `headless/`**：context 包的 `domain` / `application` / `infrastructure`（含 `src/` 根）保持 React-free；JSX 渲染器住 `apps/*` 壳内。
3. **金融算术全程 BigNumber**：`safeBN(size).times(price)`。金额 / 价格 / 数量 / 保证金 / PnL / 手续费从输入到输出留在 BigNumber 内，输入路径挡 NaN。正反例与白名单见 `coding-standards` skill 的 [`financial-arithmetic.md`](./.claude/skills/coding-standards/references/financial-arithmetic.md)。

## 落点判据

新建文件前先定桶：

| 要写的东西 | 落点 |
|---|---|
| 领域实体 / VO / 计算公式 | `contexts/<ctx>/src/domain/` |
| 跨聚合编排、多 repository 协作 | `contexts/<ctx>/src/application/` |
| HL / Polymarket wire 解码、repository、ACL | `contexts/<ctx>/src/infrastructure/` |
| 两壳共用的 hook / store / provider | `contexts/<ctx>/src/headless/` |
| JSX 渲染器、页面装配、路由 | `apps/web/src/` 或 `apps/mobile/src/` |
| API 端点 / BFF 聚合 / 密钥 | `apps/server/src/` |
| bot Worker 壳：DO 装配 / 路由 / bindings / colo 缓存装饰器 | `apps/bot/src/` |
| 策略脚本 / 交易执行 Worker 壳（用例在 `contexts/strategy` / `contexts/trade-execution`） | `apps/strategy/src/` / `apps/execution/src/` |
| Electron main / preload / `app://` 协议 / 打包配置 | `apps/desktop/src/` |
| 运营台页面（内部 SPA，ADR-0283） | `apps/ops/src/` |
| bot 的 tool 契约 / 运行循环 / DO 迁移 · bot 能力域 | `packages/{agent-tooling,agent-harness,do-sqlite}/` · `contexts/{model-access,connectors,skills,routines,execution-target}/`（ADR-0363） |
| HL SDK 封装 / WS transport / Money / NetworkConfig / 协议 VO | `packages/shared-kernel/` |
| 交易集专用机制（下单票 / chase / TWAP） | `packages/trading-kernel/` |
| 消息视图·富文本（ADR-0365）· web UI 原语/组件 | `packages/chat-kernel/` · `packages/uikit/` · `packages/widgets/` |
| 壳→context 的 runtime 注入（slot / registry） | `packages/runtime-registry/` |
| 桌面 preload API 的类型契约与常量（无实现） | `packages/desktop-bridge/` |
| 构建 / 测试 / lint 配置 | `tooling/` |
| 设计稿（只读镜像，由 `design-pull` skill 更新） | `design/` |

四桶判据（ADR-0102）：`apps/` 能独立部署 · `contexts/` 拥有领域不变量 · `packages/` 跨 context 复用且无领域不变量 · `tooling/` 不进运行时产物。

context 包的门 = `exports`：`.`（两壳，纯 headless）恒在；`/server`（Worker 壳与其它 context，无 React）、`/shell`（两壳非渲染代码）、`/contract`（契约）、`/testing` 按需开，Worker 壳缺门就**先开门**（ADR-0341）。

## 已裁决不做

要推翻先写新 ADR；替代方案与出处见 [`ARCHITECTURE.md`](./ARCHITECTURE.md)「禁止的设计」：

自有撮合 / 自有金融权威源 · 统一 `Market` 实体 / 全局 market store / Market Data 上帝 context · 内部 domain-event 总线 · context 包里放 JSX 渲染器 · SSR · 每 context 各开 WS 连接 · 在 kernel 集中解码 · `staking` 并进 `vaults` · `outcome` 并进 `perps`

## 权威源

| 状态 | 谁说了算 |
|---|---|
| 订单 / 仓位 / 成交 / 资产 / 保证金 | Hyperliquid L1，客户端直连 |
| Polymarket 市场与持仓 | Polymarket 基础设施 |
| 不能进浏览器的密钥 / 公开读聚合 / 受鉴权的非金融用户数据 | `apps/server` |
| 订阅 / 权益 / 营收账本 | `apps/server` BILLING_DB，法币侧权威在 Stripe / Apple（ADR-0236） |
| Bot 的线程 / Run / Routine / 模型凭证 | `apps/bot`（DO SQLite + KV `BOT_CONFIG`） |
| 策略脚本 / 版本 / 运行配置 / 回测 / 模拟账本 · 委托 / 交易策略 / 审批结算 / 执行账本 | `apps/strategy` · `apps/execution`（DO SQLite；execution 非金融权威，HL L1 才是） |

🔒 `apps/server` / `apps/bot` / `apps/strategy` / `apps/execution` **永不是**金融状态的权威源（ADR-0083 / ADR-0227）。

**决定交易页形状的协议事实**：HL 是单一 HyperCore 账户挂一切，perps 持仓 / spot 余额 / vault 权益 / staking 全结算到同一 Master Wallet，每笔 action 共用同一 Agent Wallet 签名 + 同一 builder fee 注入。故交易页 = **账户层恒在，市场层按 coin 语法切**。

## Hyperliquid 业务硬规则

任何 HL 业务 / 协议问题（公式 / 字段语义 / endpoint / funding / 保证金 / 清算 / cloid / nonce / builder code / WS / reject code / 精度），**先查官方文档** <https://hyperliquid.gitbook.io/hyperliquid-docs>，结论附 URL。

训练记忆与 CEX 类比在 HL 上默认是错的（5 sig figs 价格、F1 allMids 过滤、signed PnL、tier 递推 deduction、oracle-price funding）。文档没写明的边界，写 spike 实测（mainnet/testnet）+ `FINDINGS.md`。

次级源以官方 doc 为最终判官：`.scratch/<feature>/` 的冻结 PRD 与 spike FINDINGS、[`docs/spikes/`](./docs/spikes/)、tracker 票。`contexts/prediction` 是唯一非-HL 交易 context，判官是 [docs.polymarket.com](https://docs.polymarket.com)。

## 方案选型与变更范围

两个轴分开：

- **方案选型（怎么做被要求的事）走最佳实践。** 新功能 / 迭代 / 重构 / 基建 / 架构决策把历史实现当可推翻的存量，改动大也照做。推荐项是最佳实践本身，附 blast radius + 迁移成本供大佬权衡；大改前讲清方案与影响，由大佬拍板。金融算术 / HL 文档等硬规则照旧。
- **变更范围（没被要求的事）收敛。** 每一行改动都能追溯到用户需求。相邻代码的命名 / 注释 / 格式保持原样，顺带改动处匹配既有风格；无关 dead code 报告给大佬定。你的改动造成的孤儿 import / 变量 / 函数必须清理。

机器生成产物（lockfile / tokens / `design/` 镜像）由源头重写后整体提交。

## React 硬规则

写 React 前读 `coding-standards` skill 的 [`references/react.md`](./.claude/skills/coding-standards/references/react.md)：useEffect 决策树；HL 走 `@sigla/shared-kernel` 的 `.` 门 SDK，非 HL HTTP 走 React Query；React Compiler 已开，memo 交给它。

UI 库：web `@sigla/uikit` / `@sigla/widgets`，mobile `apps/mobile/src/ui`。

## 质量门

质量门在 CI（`.github/workflows/ci.yml`，判官 `ci-ok`，ADR-0308）；推前自查 `pnpm check`（`--only <job>` 挑 job）；只改 React 跑 `pnpm react-doctor --scope changed`。agent 流水线不等 CI：合 develop 前跑 `pnpm check`，推完即收尾；develop 红由专职 agent 接手。

依赖更新走 [`dependency-updates.md`](./docs/agents/dependency-updates.md)；各 `AGENTS.md` 有体积预算（`pnpm agents:budget`）。

## 工作区

改 `apps/**` 先读壳 `AGENTS.md`；`contexts/**` / `packages/**` 按「落点判据」+ 包 `CONTEXT.md`。

搜内容用 `rg`，别 `grep -r`（`.worktrees` 慢）。

⚠️ **现状约束**：签名活路径（approveAgent / approveBuilderFee / 下单 / 网络切换 / 入金）需 testnet QA 跑通才上生产，web 与 mobile 各自验。

## 任务路由

| 你要做的事 | 去哪 |
|---|---|
| 产品取舍 / 对外文案 / 新功能要不要接 Bot | ADR-0232 + [`CONTEXT.md`](./CONTEXT.md)（品牌与定位术语） |
| context 有哪些 / 谁跟谁说话 / 业务术语 | [`CONTEXT-MAP.md`](./CONTEXT-MAP.md) → 各 `contexts/<ctx>/CONTEXT.md` |
| auth / onboarding / 签名 | [`contexts/account/`](./contexts/account/) + 各壳 `platform/auth/` |
| i18n / 文案 / locale | `coding-standards` skill + ADR-0012；加删语言只改 `packages/i18n-locales`（ADR-0094） |
| 调试 HL 数据 bug（数字不对 / 字段语义） | `diagnosing-bugs` skill + 该 context `CONTEXT.md` + HL 官方 doc；实时数据见 [`debugging-realtime.md`](./docs/agents/debugging-realtime.md) |
| 写 / 改 UI（两壳） | [`design/project/ds/berth/README.md`](./design/project/ds/berth/README.md)：Sigla Design System 规则与 token |
| 照设计稿实现 / 交接设计稿 | [`issue-tracker.md`](./docs/agents/issue-tracker.md)「设计稿交接与读取」 |
| 改设计稿（改屏 / 新建屏 / 改 Mobile kit / 调 canvas） | `design-edit` skill；设计稿票走 `design-ticket` skill |
| 复现 / 观察 UI bug | web 用 `verify` skill（ego-browser，约定见 `sigla-browser`）；mobile 用 `verify-mobile` skill |
| TS / React / 命名 / 表单 / 性能 / 测试写法 | `coding-standards` skill |
| 写 / 改动画（两壳） | `coding-standards` skill 的 [`references/animation.md`](./.claude/skills/coding-standards/references/animation.md) |
| 选测试层 / 分层 test-kit | ADR-0051 + [`test-evidence.md`](./docs/agents/test-evidence.md) |
| 类型错误 / tsconfig / 全仓类型覆盖 | [`typecheck.md`](./docs/architecture/typecheck.md) |
| 改 HTTP / RPC 契约 | ADR-0319 + [`contract-compat.waivers.json`](./scripts/release/contract-compat.waivers.json)（ADR-0371） |
| 一批票分给多个会话（分诊 / 实现 / 审计） | [`parallel-sessions.md`](./docs/agents/parallel-sessions.md)；分诊走 `triage-batch` skill |
| 查 ADR | `ls docs/adr/`（文件名即摘要） |

## Issue tracker

票与 PRD 在自托管 **Multica**（<https://multica.sigla.pro/sigla>，项目 `Sigla`，票号 `SIG-<n>`），走 `multica` CLI；代码、PR、CI 在 GitHub（ADR-0309）。操作、建票契约、冻结存档（`.scratch/` PRD / GitHub issues / Linear `SIGLA-<n>`）的读法全在 [`issue-tracker.md`](./docs/agents/issue-tracker.md)。

- 票号写 `SIG-123`（`#123` 指向 GitHub）；既有 `SIGLA-<n>` 引用原样保留，它们指 Linear 冻结存档。
- 建票显式带 `--status` / 负责人 / `--project`。
- 🔴 **做完一张实现票，收尾 = 勾 AC + 带偏差的证据 comment + 状态推到 `done`**（标签不动）。tracker 不会自己动，不推会让后一票在 frontier 查询里开不了工。
- 状态 = 能不能开工（`backlog` 不能 / `todo` 就绪，ADR-0315）；分诊进度看标签，见 [`triage-labels.md`](./docs/agents/triage-labels.md)。
