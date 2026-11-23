# apps/execution — Sigla 交易执行环境 Worker

所有者 DO（`ExecutionOwner`，DO 名 = users 的 `user_id`）+ 命名 RPC 入口 `TradeExecutionRpc`。架构见
[ADR-0320](../../docs/adr/0320-trade-execution-environment-own-context-and-worker.md)，领域在
[`contexts/trade-execution`](../../contexts/trade-execution/CONTEXT.md) 的 `/server` 门，工作规则见 [`AGENTS.md`](./AGENTS.md)。

## 命令

| 命令 | 作用 |
|---|---|
| `pnpm -F execution dev` | 本地 wrangler dev（`SIGLA_EXECUTION_PORT`，缺省 9087）；先 seed 本地 Secrets Store。根 `SIGLA_DEV_BACKEND=local pnpm dev` 一起起 |
| `pnpm -F execution test` | unit + integration（workers 池） |
| `pnpm -F execution cf:types` | 重新生成 `src/worker-configuration.d.ts` |
| `pnpm -F execution cf:deploy` | 部署 testnet（`--env mainnet` = mainnet）；日常走发布管线（ADR-0318） |

## 端点

| 面 | 端点 | 说明 |
|---|---|---|
| RPC | `TradeExecutionRpc.request / readiness / approvals / routineGrants / revokeRoutineGrant` | bot 与 strategy 经 service binding 调 |
| HTTP | `GET /delegations`、`POST /delegations/hl/requests`、`POST /delegations/requests/:id/{submit,abandon}`、`POST /delegations/hl/revoke` | 委托授权（提交 / 放弃只在手机） |
| HTTP | `GET/PUT /trading-policy`、`POST /trading-policy/kill-switch` | 交易策略与 kill switch（调松 / 解除只在手机） |
| HTTP | `POST /approvals/:id/answer { approved }` | 交易审批结算（会话实时复验；批准只认手机） |
| HTTP | `GET /version` | 发布确认探针（ADR-0318 §4.2） |

## 部署资源

| 资源 | testnet | mainnet |
|---|---|---|
| Worker / 域名 | `sigla-execution-testnet` · `execution.testnet.sigla.pro` | `sigla-execution-mainnet` · `execution.sigla.pro` |
| Queue（producer；apps/bot 消费） | `sigla-execution-events-testnet` | `sigla-execution-events-mainnet` |
| Secrets Store（store `25cb…86f`） | `SIGLA_BOT_DELEGATION_KEK_TESTNET`、`SIGLA_BOT_DELEGATION_ATTESTATION_KEY_TESTNET` | `…_MAINNET` 同名两枚 |
| AE dataset（`hl_request`） | `sigla_bot_testnet` | `sigla_bot_mainnet` |

委托根与 attestation key 沿用 SIG-82 建的同一份 secret（attestation 地址按网络编译进手机金库登记表，不能换值）；只改了绑定的 Worker。
委托根轮换：录新值 → 旧值挂 `DELEGATION_KEK_PREVIOUS`（手写 binding，轮换期内）→ 委托巡检重包 DEK 后撤掉。
