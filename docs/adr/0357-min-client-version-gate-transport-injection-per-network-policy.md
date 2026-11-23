---
status: accepted
date: 2026-11-21
supersedes: []
amends:
  - 0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version
superseded_by: []
amended_by:
  - 0364-release-pipeline-edge-gates-stale-release-insufficient-hold-contract-rollback
  - 0368-mobile-version-reuse-explicit-bump-on-ship
codified_in:
  - packages/client-version/src/hono.ts
  - packages/client-version/src/transport.ts
  - packages/client-version/src/releases.test.ts
---

# 0357. 最低客户端版本闸落地修订：传输层注入版本头、policy 按网分行、web 线取上一次成功发布

## Status

Accepted（2026-11-21，SIG-46 子票 SIG-81 按大佬「不妥协、最佳实践自拍」授权代拍板）。合入后正文冻结，只有上面的 frontmatter 可改（规则见 [`README.md`](./README.md)）。

## 背景

[0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version](./0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md) §6 定了最低客户端版本闸：版本头 `X-Sigla-App-Version`、426 `CLIENT_VERSION_UNSUPPORTED`、`policy.json` + `releases.json`、mobile 强升 / web 刷新 / desktop 更新。SIG-81 落地时实测出 §6 原文有五处照做会出错或做不到。

## 决定

§6 的决定本身不变，以下五处以本 ADR 为准：

1. **头在传输层附加，不只在 contract-kit 客户端里加。** 第一方请求里仍有大量不经 `createContractClient` 的路径（ky / 裸 fetch / partysocket / 各 context 的 WS），漏带一个即恒 426。改为壳在 boot 最早处调 `@sigla/client-version` 的 `installClientVersionTransport`：包一层全局 `fetch` / `WebSocket`，只给自家 api / bot / strategy origin 带 `X-Sigla-App-Version` / `sigla_app`，并认出 426 交壳处置（同 Sentry 的 trace 头注入）。取值由壳给：web 壳适配器 `clientAppVersion()`（web = 发布序号，非发布构建 `web/dev` 不设线；桌面渲染层 = App 版本），mobile = `expo-application` 的原生版本，桌面执行器自带头。`runtime-registry` slot 只活在 React 树里，传输层够不着，不经它。
2. **`policy.json` 按网分行**：`{ testnet: { ios, android, desktop }, mainnet: {…}, emergency? }`。两个网是两个 App / 两条桌面渠道（ADR-0303），发版节奏独立，一条线管不住两边。Worker 用 var `CLIENT_VERSION_NETWORK` 选行（三个 Worker 各环境都配；值 `off` 只给集成测试）。
3. **web 线 = 上一次成功发布的序号**，不是 `release - 1`：序号是 GitHub run id、不连续。发布管线给 Worker 多注入 `--var SIGLA_PREV_RELEASE:<上一条成功 Deployment 的 release>`（scripts/release/deploy.mjs），首发没有上一版时线 = 本版。
4. **豁免表多三类**（各 Worker 的中间件文件里逐条写理由）：浏览器原生请求（CSP 上报、`<img>` 直读的群图片 / 本地头像、系统浏览器顶层打开的 OAuth 回调与 Drive Picker 页）、凭 Worker secret / Access 的内部运维入口（运营台、冷归档实测、云电脑封禁、部署平价探针），以及边缘共享缓存的匿名公开读端（`PUBLIC_READ_PATH_PREFIXES`：带自定义头的跨源 GET 每次多一趟预检，且响应按 URL 共享缓存、按版本拒也拒不住，客户端对它们同样不带头）。
5. **`releases.json` 追加时机**：mobile `ship:build` 出包前查版本未登记、出包成功即登记（提交 TestFlight 是随后手动的一步）；desktop-release workflow 在清单上线后单开一个 job 登记并开 PR（workflow 本身只读，不直推受保护分支）。追加与查重统一走 `scripts/release/client-release.mjs`。支持窗口闸是 `@sigla/client-version` 包内对仓库真文件跑的测试。

## 后果

- 新增客户端（壳 / 进程）必须在 boot 最早处装 `installClientVersionTransport`，或像桌面执行器那样自己带头；漏装 = 该进程打自家 Worker 恒 426。
- 新的浏览器原生入口（`<img>` / 顶层跳转 / 第三方回调）上线时要进对应 Worker 的豁免表并写理由。
- 每次 mobile 商店发布必须升 `app.json` 的 `version`（`ship:build` 出包前闸）。
