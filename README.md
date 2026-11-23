# Sigla

**跑在 Hyperliquid 上的个人 AI 交易 Agent，钥匙始终在你手里**（聊天是主入口、交易终端是底座，[ADR-0232](./docs/adr/0232-product-positioning-personal-trading-agent-chat-first.md)）。

撮合、清算与全部金融状态都在 Hyperliquid L1，本仓库是下游消费方：经 **builder code** 对接 HL 的 `/info` / `/exchange` / WebSocket。官方前端 [`app.hyperliquid.xyz`](https://app.hyperliquid.xyz) 是只读展示逐位对齐的基准。

## 仓库地图

| 桶 | 装什么 |
|---|---|
| `apps/` | 可独立部署的壳：用户端 `web` / `mobile` / `desktop`，服务端 `server` / `bot` / `strategy`，内部运营台 `ops`，CI 基建 Worker `turbo-cache` |
| `contexts/` | 拥有领域不变量的 bounded context，每个一个 `@sigla/*` 包；清单与关系见 [`CONTEXT-MAP.md`](./CONTEXT-MAP.md) |
| `packages/` | 跨 context 复用、本身无领域不变量的横向包：`shared-kernel`（HL SDK / WS / Money）、`uikit` / `widgets`、`design-tokens` 等 |
| `tooling/` | 只在开发与 CI 里跑的基建（ESLint 规则、vitest 配置、设计画布），不进运行时产物 |

四桶判据（[ADR-0102](./docs/adr/0102-directory-four-buckets-and-slicing-constitution.md)）：`apps/` 能独立部署 · `contexts/` 拥有领域不变量 · `packages/` 跨 context 复用且无领域不变量 · `tooling/` 不进运行时产物。

## 本地起步

Node 与 pnpm 的版本以 `.nvmrc`、`package.json` 的 `engines` / `packageManager` 为准（`nvm use` + `corepack enable` 对齐），不要用系统默认的 Node。

```bash
pnpm install
pnpm dev        # web 壳 http://localhost:7001，默认连 staging 后端
```

`pnpm dev` 默认只起 `apps/web`（`SIGLA_DEV_BACKEND=remote`）。要在本地起 API / Bot / Strategy 三个 Worker：

```bash
SIGLA_DEV_BACKEND=local pnpm dev   # vite :7001 + server :8787 + bot :8788 + strategy
```

单起一个壳：

```bash
pnpm -F web dev       # 只起 web
pnpm -F server dev    # 只起 API Worker
```

原生 App 首次要 prebuild + pod install，模拟器 / 真机与出包路径见 [`apps/mobile/README.md`](./apps/mobile/README.md)（最快体验：`pnpm -F mobile start:go` 用 Expo Go 看公共行情屏；内置钱包 / Account 走 dev client，见该 README）。

端口、后端开关与 DEV 自动登录的完整口径见 [`.agents/skills/run/SKILL.md`](./.agents/skills/run/SKILL.md)。

## 质量门

```bash
pnpm check        # 与 CI 同一份清单；--only <job> 挑着跑
pnpm typecheck    # 全仓类型覆盖（不是 tsc -b，见 docs/architecture/typecheck.md）
pnpm lint         # ESLint（架构铁律即 lint error）
pnpm test         # 单元 + 集成测试
pnpm build        # 全部产物
```

判官是 CI 的汇总 job `ci-ok`（[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)，[ADR-0308](./docs/adr/0308-ci-owns-quality-gates-local-keeps-irreversible-checks.md)）。本地钩子只做防泄密与 Node 版本检查，不等同于质量门。

## 票与决策

| 你要 | 去 |
|---|---|
| 票 / PRD / 讨论 | [Multica](https://multica.sigla.pro/sigla)（项目 `Sigla`，票号 `SIG-<n>`），CLI 用法见 [`docs/agents/issue-tracker.md`](./docs/agents/issue-tracker.md) |
| 某个决策为什么是这样 | [`docs/adr/`](./docs/adr/)：文件名即摘要，`ls docs/adr/ \| grep -i <主题>` 就是检索；编号约定见 [`docs/adr/README.md`](./docs/adr/README.md) |
| 架构与闸的对照 | [`ARCHITECTURE.md`](./ARCHITECTURE.md) |
| 业务术语 / context 关系 | [`CONTEXT-MAP.md`](./CONTEXT-MAP.md) → 各 `contexts/<ctx>/CONTEXT.md` |
| 品牌与产品定位 | [`CONTEXT.md`](./CONTEXT.md) |

## 贡献

- **分支**：从 `develop` 切，分支名带票号（如 `feat/sig-127-readme`）。
- **commit**：Conventional Commits，标题带票号 `SIG-<n>`。
- **推送**：`develop` 是集成分支，推送后自动上 testnet；`main` 是生产分支，受保护禁直推。日常路径 = 功能分支 push → PR 到 `develop` → testnet 验过再 PR `develop → main`。推前想自查跑 `pnpm check`；完整流程与推后分诊见 [`.agents/skills/push/SKILL.md`](./.agents/skills/push/SKILL.md)。
- **提交前**：按 [`.agents/skills/commit/SKILL.md`](./.agents/skills/commit/SKILL.md) 自查敏感数据（`*.har` 等抓包文件会被入库闸拦）。

AI agent 的操作规则不在本文件：[`CLAUDE.md`](./CLAUDE.md) / [`AGENTS.md`](./AGENTS.md) 是 agent 入口；壳级规则在 `apps/<壳>/AGENTS.md`，context 规则在 `contexts/<ctx>/CONTEXT.md`。
