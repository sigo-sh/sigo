---
name: run
description: 启动 Sigla Web 开发服务器（端口 / 环境变量 / 默认入口 URL）
---

## 启动命令

从仓库根目录运行：

```bash
pnpm dev
```

起什么由 `apps/web/.env*` 的 **`SIGLA_DEV_BACKEND`** 决定（SIGLA-1843，仅 dev 构建生效），它一次定 API + Bot 一对 origin：

| `SIGLA_DEV_BACKEND` | 壳打的后端 | 根 `pnpm dev` 起的进程 |
|---|---|---|
| `remote`（默认，不配即此） | `https://api.testnet.sigla.pro` + `https://bot.testnet.sigla.pro` | 只有 `apps/web` 的 Vite，**零 Worker** |
| `local` | `http://localhost:$SIGLA_API_PORT` + `http://localhost:$SIGLA_BOT_PORT` | Vite + `apps/server`（起前自动跑本地 D1 migration）+ `apps/bot`（起前幂等 seed Secrets Store 与 KV `paused=false`，并起 provider 替身）+ `apps/strategy`，各一个 `wrangler dev`，service binding 经按检出隔离的 dev registry 连通 |

`local` 全新 state 一条命令即可用（SIGLA-2509）：每个 Worker 各一份本地 state（`apps/<worker>/.wrangler/state`），wrangler 全仓单版本（`pnpm-workspace.yaml` catalog）；不用手种 KV、不用改 `.dev.vars`，Bot 聊天走替身回声（设了 `BOT_HOSTED_DEEPSEEK_API_KEY` 才连真 provider）。本地 Worker 状态坏了（如升级 wrangler 后 workerd SQLite schema 报错）：停栈后删对应 `apps/<worker>/.wrangler/state` 重起，只清本地缓存。

两轴不能分开配：bot 经 service binding 找同环境的 server 认 users 会话，「本地 API + staging Bot」必挂。dev 下残留旧的 `SIGLA_PUBLIC_API_BASE_URL` / `SIGLA_PUBLIC_BOT_BASE_URL` 启动即报错——删掉那行，改用本开关。临时切换直接在命令前传：`SIGLA_DEV_BACKEND=local pnpm dev`。

**壳与后端是不同 origin，本地就是跨源**——与生产同构，CORS/preflight 在本地即暴露。只想起其中一个：`pnpm -F web dev` / `pnpm -F server dev` / `pnpm -F bot dev`（bot 单起时 SERVER binding 是 `[not connected]`，带会话的请求会失败）。

## 端口

- Vite 壳：**7001**（`apps/web/vite.config.mts`）。**strictPort：被占直接报错、不顺延**——顺延后实际端口与你以为的对不上，`dev-slot` 的端口锁与归属判断也会失真。
- 本地 API Worker：**8787**；本地 Bot Worker：**8788**；bot 的 provider 替身：**Bot 端口 + 2000**（只在 `local` 下起）。
- 换端口用 env（不用 `--port`：turbo 的 `--` 透传会同时喂给多个进程），成组换：
  `SIGLA_WEB_PORT=7002 SIGLA_API_PORT=8789 SIGLA_BOT_PORT=8790 SIGLA_DEV_BACKEND=local pnpm dev`。
  CORS 不限端口：本地与 staging 的 API / Bot Worker 都放行 `http://localhost:*` / `http://127.0.0.1:*`（`@sigla/cors-policy`，ADR-0222）。
- **agent 验证不要手起**：走 `verify` skill 的 `node scripts/dev-slot.mjs web start`，它负责多 worktree 下的端口锁、清残留和归属确认。

## 环境

`apps/web/.env.local` 已设 `NETWORK=testnet`，无需额外配置。

### DEV 自动登录（可选）

`apps/web/.env.local` 的 **`DEV_AUTO_AUTH`** 是大佬的开关（agent 只读不改，要临时覆盖就在启动命令前传同名环境变量）。设为 `1`（总闸）且配了 **`DEV_WALLET_PK=0x<testnet 私钥>`**（凭证，均无 `VITE_` 前缀）后，DEV 启动即用该私钥本地签名身份**自动连上并 onboarding 到可交易**，无需点 Connect / 弹钱包——`/verify` 直接验登录态视图。

- `DEV_AUTO_AUTH=1` 是**总闸**：关掉（或删除该行）即使配了私钥也完全不注入——回落到正常 Connect 流程。
- `DEV_WALLET_PK`：master 私钥（0x + 64 hex，用哪把 key）。开总闸后自动派生 agent 并签 approveAgent/approveBuilderFee 一路到**可下单**（需 key 有 testnet 余额，agent 会被真注册到 HL）。
- 私钥**仅非生产构建**注入（vite.config 守卫），且 `.env.local` 已 gitignore。务必用 **testnet 一次性钱包**，绝不放 mainnet 私钥。
- 机制：`apps/web/src/platform/wallet/devWalletSources.ts` → `@sigla/account` `createLocalWalletSource`。
- users 会话（Bot / 资料 / 收藏）：同一把私钥对 `SIGLA_DEV_BACKEND` 所选后端的 API 走 SIWE，Bearer 落进设备会话存储（`platform/auth/dev/devUserSessionLogin.ts`，SIGLA-1840）。`remote` 下会话建在 staging 的 `sigla-users-testnet`（7 天内复用，不无限增长）；设备会话按 API origin 隔离，切换后端不串 token。后端连不上则退回登录弹窗；页内登出后不自动重登，刷新即重建。

## 默认入口 URL

```
http://localhost:7001/en-US/trade/ETH
```
（用 `SIGLA_WEB_PORT` 换过端口时改成那个）

`/`（根路径）会自动重定向到默认 locale + 默认交易对。

## 各 context 验证入口

按 context 找具体入口 URL（perps / spot / outcome / account / settings）→ 见 `verify` skill「按 context 找验证入口」（单一事实源，本 skill 只管默认入口 + 端口/环境）。

## 注意事项

- dev server 启动需约 5–10 秒，等待 `VITE vX.X ready` 出现后再导航
- 浏览器 console 报 CORS（`No 'Access-Control-Allow-Origin'`）= 壳的 origin 不在该 Worker 的白名单里：
  先确认打的 Worker 的 `vars.SIGLA_ENV`（production 永不放行 localhost），再看部署是否落后于代码；`local` 下 `/api/*` 连接被拒 = API Worker 没起来
- Outcome 市场仅 testnet 有，mainnet 不显示
- 若浏览器侧报连接拒绝，**先确认 dev server 进程已起来、端口对得上日志**（最廉价、最常命中）；浏览器驱动走 ego-browser，用法见 `sigla-browser` skill
