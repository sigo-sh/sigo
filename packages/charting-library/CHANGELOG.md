# @sigla/charting-library 变更日志

记录 TradingView Charting Library vendor 升级历史。Build 字符串与 `scripts/verify-integrity.mjs` 的 `EXPECTED_DESCRIPTIONS` 表对齐。

## 3.0.0 — 2026-05-29

- **切换 vendor** v30.2.0 → v27.004
  - 新 build：`CL v27.004 (internal id 1ca8700b @ 2024-04-17T14:32:06.723Z)`
  - 起因：v29+ 起 TradingView 把 `createOrderLine` / `createPositionLine` / `createExecutionShape` 锁到 Trading Platform widget（需提供 `broker_factory`），业务代码长期依赖普通 widget 直接调用这些 API，v30 运行时报 `createOrderLine is only available on Trading Platform`
  - 删除 `vendor/v30/`，回到单 slot vendor 结构
  - `src/index.ts` 与 `src/runtime-assets.{ts,cjs}` 切到 `vendor/v27/`
  - `apps/web` `tradingViewVersion` 由 30 改 27
  - v27 `createOrderLine` 是同步签名（返回 `IOrderLineAdapter`），与现有 `createTradeLine.js` 链式调用原生匹配
  - 后续要升 v29+ 必须先把业务代码迁到 Trading Platform 模式

## 2.0.0 — 2026-05-29

- **升级 vendor** v24.004 → v30.2.0
  - 新 build：`CL v30.2.0 (internal id 889635ab5e3bd31aa685c07ac870cfe4d0f7caca @ 2025-12-22T14:43:22.549Z)`
  - 删除 `vendor/v24/`（562 个文件）
  - `src/index.ts` 与 `src/runtime-assets.{ts,cjs}` 切到 `vendor/v30/`
  - `apps/web` `tradingViewVersion` 由 24 改 30
  - 拷贝 ignore 增加 `**/datafeeds/**`：v30 的 datafeeds 含 TS 源码 + lib 编译产物，仅展示用，不进 dist

## 1.0.0 — 2026-05-29

- **新建 package**：从 `apps/web/src/.../tradingview/lib/charting_library.esm.js` + `apps/web/public/chart_library/` 抽离为 workspace 包 `@sigla/charting-library`。
- 落地 vendor `v24/`（CL v24.004，build `CL v24.004 (internal id 8ab257ed @ 2023-04-24T19:22:25.354Z)`）。
- 落地 vendor `v30/`（CL v30.2.0）作为升级预备槽，未引用。
- 引入 `scripts/verify-integrity.mjs`：校验 shell↔bundles 引用自洽 + vendor build description 钉死。
- `apps/web` 通过 `output.copy` 把 vendor 目录拷到 `dist/chart_library/`，去除对 `S3_URL` env 的依赖（CDN → 同源）。
- 详见 ADR [`docs/adr/0001-tradingview-vendor-as-workspace-package.md`](../../docs/adr/0001-tradingview-vendor-as-workspace-package.md)。
