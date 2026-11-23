---
status: accepted
date: 2026-10-29
supersedes: []
amends:
  - 0083-apps-server-standalone-hono-cross-origin-api
superseded_by: []
amended_by: []
codified_in: []
---

# 0209. mobile 正式包配置只由 commit + EAS profile 决定，不读出包机器的 `.env.local`

Date: 2026-10-29

## Status

Accepted（大佬授权按最佳实践决策：「不考虑任何历史负担」）。

部分取代 [ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md) D8 中「mobile 的 API origin 由 `EXPO_PUBLIC_SIGLA_{TESTNET,MAINNET}_API_BASE_URL` 注入」一句：origin 改为代码常量；注入点（`apiConfig.setBaseUrl`）与「mobile 天生跨源」的判断不变。SIGLA-1654 的 `EXPO_PUBLIC_SIGLA_{TESTNET,MAINNET}_BOT_BASE_URL` 同步退役。

补充：[ADR-0303](./0303-mobile-one-app-per-hl-network.md) 把 App 身份（bundle id / 显示名 / scheme / 关联域名）也纳入本规则，按网络出两个 App。

## Context

testnet TestFlight 包打开 Bot tab 显示「当前版本无法使用 Bot」。这是 `botTabState` 的 `config` 分支：bot / User API origin 没有内联进 bundle。

`ship-testflight` 出包时执行 `export $(grep -E '^EXPO_PUBLIC_' .env.local | xargs)`，正式包的行为由出包机器上那份 `.env.local` 决定。`.env.local` 不入库，每台机器、每个 worktree 各有一份（worktree 创建时拷贝一次，之后不同步）。SIGLA-1654 在 10-24 新增 bot origin 后，多个旧 worktree 的副本缺这一行；从这类检出出包，或漏掉 export 步骤，都会出这个坏包。JS 测试、typecheck、`BUILD SUCCEEDED` 全绿，只有装机后才暴露。

同类变量盘点：

| 变量 | 性质 | 本 ADR 前 |
|---|---|---|
| `EXPO_PUBLIC_HL_NETWORK` | 正式包配置 | 已钉 `eas.json` profile，缺失即抛 |
| API / Bot origin ×4 | 正式包配置，公开 URL，与 HL 网络一一绑定 | `.env.local` |
| `EXPO_PUBLIC_FILL_NOTIFICATIONS_{IOS,ANDROID}` | 正式包功能开关 | `.env.local` |
| `EXPO_PUBLIC_PRIVY_*` / `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` | 无（SIGLA-1544 后零引用） | `.env.local` 残留 |

## Decision

1. **正式包的全部行为配置只由 commit + EAS build profile 决定。** `.env.local` 只服务开发期（metro / `pnpm ios`），出包流程不再读它。
2. **API / Bot origin 写成代码常量**（`apps/mobile/src/platform/api/siglaOrigins.ts`），按 `EXPO_PUBLIC_HL_NETWORK` 选：testnet ↔ `api/bot.testnet.sigla.pro`，mainnet ↔ `api/bot.sigla.pro`。两者与网络是固定绑定（bot 用 server 的会话验证 RPC，必须同一套环境），没有可配置的理由。类型上恒为 `string`，「未配置」这一态从代码里删除（`botTabState` 的 `config` 分支、`BotUnavailableView` 的对应文案、各处 `botBaseUrl() !== undefined` 守卫）。
3. **开发期覆盖只在 `__DEV__` 下生效**：`EXPO_PUBLIC_SIGLA_API_BASE_URL` / `EXPO_PUBLIC_SIGLA_BOT_BASE_URL`（指本地 `wrangler dev`）。release 包不读，`.env.local` 里留着 `127.0.0.1` 也进不了 TestFlight。覆盖值非法时直接抛，不静默回落。会话清理清单（`knownApiOrigins`）= 两网常量 + 开发期覆盖值。
4. **功能开关钉进 `eas.json` 各 profile 的 `env`**，随 commit review。成交推送两平台在全部 profile 设为 `true`；代码另有 testnet-only 门（ADR-0174），mainnet 包即使为 `true` 也不开。
5. **出包流程删掉 `.env.local` 注入**，并清理已死的 Privy / WalletConnect 变量。

## Consequences

- 同一 commit + profile 在任何机器、任何 worktree 出的包逐字节同配置；这类坏包从结构上不再可能。
- 换 server / bot 域名要改代码并发版，而不是改环境变量。域名与网络绑定，本来就随发版走。
- 要验 release 分支的单测用 `vi.stubGlobal("__DEV__", false)`；`apps/mobile/vitest.setup.ts` 默认把 `__DEV__` 设为 `true`。
- 本地切网后 metro 仍需 `--clear`（SIGLA-712 的 transform 缓存问题不变）。
