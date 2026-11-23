# apps/turbo-cache — turbo 远程缓存 Worker 工作规则

本单元零 UI、零 React、零 context 依赖。部署 / 轮换 token / 清空 / 下线见 [`docs/agents/ci-runner.md`](../../docs/agents/ci-runner.md)「turbo 远程缓存」。

## 定位

基建 Worker（[ADR-0316](../../docs/adr/0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate.md) §4，SIG-96）：
自写 turbo 远程缓存 HTTP API 的子集，数据在 R2 `sigla-turbo-cache`，域名 `turbo-cache.sigla.pro`。只有一个环境（缓存不分
testnet / mainnet），不随产品发布：ADR-0318 的发布管线须把它标 `skip`，手动 `pnpm -F turbo-cache cf:deploy`。

## 边界

- **端点只有五个**（`src/index.ts`）：`GET /v8/artifacts/status`（不鉴权）、`HEAD` / `GET` / `PUT /v8/artifacts/:hash`、
  `POST /v8/artifacts/events`（空实现）。turbo 客户端用到新端点再加，加之前对照 turbo 源码确认请求形状。
- **R2 key = `<teamSlug>/<hash>`**：与东京 ducktors 时代布局一致，改了存量对象全部失效。team 只认 `sigla`。
- **鉴权**：两份 secret（逗号分隔、常量时间比较）：`TURBO_WRITE_TOKENS`（CI，`HEAD` / `GET` / `PUT`）与 `TURBO_READ_TOKENS`（本地等，只 `HEAD` / `GET`）；无效 / 缺失 token 401，读 token 发 `PUT` 403。不做缓存签名（SIG-96「不做」）。
- **写远程只归 CI（服务端强制，SIG-185）**：本地只发读 token，`PUT` 被 Worker 拒；客户端 `TURBO_CACHE=local:rw,remote:r` 是第二道（理由见 ci-runner.md「本地接入」）。旧 secret `TURBO_TOKENS` 已删、代码不再读，不做兼容回退。
- **测试**：`src/index.test.ts` 跑在 vitest-pool-workers（真 workerd + miniflare 本地 R2），两份 token 替身在 `vitest.config.ts`。
- 改了 `wrangler.jsonc` 跑 `pnpm -F turbo-cache cf:types`（CI `workers` job 查漂移）。
