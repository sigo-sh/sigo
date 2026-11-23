# apps/server — API / BFF 服务端工作规则

## 定位

第一方独立后端 / BFF（**Hono on Cloudflare Workers**，[ADR-0083](../../docs/adr/0083-apps-server-standalone-hono-cross-origin-api.md)），与 `apps/web` / `apps/mobile` 并列的可部署单元，两壳与它**跨源**通信。
零 UI、零 React：根文件里写给 UI 壳的规则（uikit / React Query / Tailwind / ego-browser / i18n 文案）在这里不适用。

## 边界

- **charter**：本服务只承载三类东西——不能进浏览器的密钥、公开读聚合 / 代理、受鉴权的非金融用户数据。订单 / 资产 / 仓位 / 成交的权威源是 Hyperliquid / Polymarket，客户端直连；「顺手在服务端存一份仓位 / 挂单 / 成交」= 造第二真相源，否决。缓存公开读数据不算越界，判据：**这份数据丢了，用户的钱有没有事**。
- **import 只走 `@sigla/<ctx>/server` 门，React-free**（lint error，`eslint.config.mjs` block 12a，scope `SERVER_RUNTIME_FILES`，含测试文件——`vi.mock("<门>")` 的门写错会让 mock 静默不生效）。`/server` 门缺符号 → 去 `contexts/<ctx>/src/server.ts` 补导出。
  - `/server` 门与 ADR-0049「单 `.` 门」是两条轴：0049 分平台 UI，`/server` 分运行时目标。
- **route 契约**（405 / CORS 先于业务门 / 边缘缓存自声明 / 时间取 `c.get("nowMs")`）：写 route 前读 [`src/routes/AGENTS.md`](./src/routes/AGENTS.md)。
- 🔴 `devDependencies` 的 `@vitest/expect` 是**解析钉**，保留；删了 workers 池整体起不来。根因与症状见 [`vitest.config.ts`](./vitest.config.ts) 顶部注释。

## 目录结构

```
apps/server/
├── src/
│   ├── index.ts        # Worker 入口：唯一 `export default`（模块 Worker 契约，eslint 白名单第 7 条）
│   ├── app.ts          # composition root：middleware 顺序 + `app.route()` 挂载
│   ├── bindings.ts     # `ServerEnv`：env 绑定 + context 变量的类型契约
│   ├── http.ts         # `json(body, status)`：全服务统一响应形状（错误体恒 `{ error: string }`）
│   ├── middleware/     # 跨切件（Hono middleware）
│   ├── platform/       # CF 运行时能力适配
│   ├── ops/            # 运维对账（cron 驱动、不对用户）
│   └── routes/         # 按业务面分，不按技术分层；`ping.ts` / `version.ts` 是跨面探针，留在 routes 根
└── wrangler.jsonc      # 部署配置（+ `wrangler.local.jsonc` 本地）
```

| 要写的东西 | 落点 |
|---|---|
| 某个业务面专用 | `routes/<面>/` |
| 被多个面复用的跨切逻辑 | `middleware/` |
| 对 CF 平台能力的适配 | `platform/` |
| cron 驱动的基础设施对账（不对用户、不碰产品数据） | `ops/` |

目录形态由 `pnpm arch:dir-shape` 探针守（区块根只住真跨面共享件 + 单层文件数上限）。

## 命令与收尾

```bash
pnpm -F server check-types
pnpm -F server test          # unit（node 池）+ integration（workers 池）
pnpm -F server lint
pnpm -F server dev           # 本地 :8787
```

改了跨源 / 会话门 / 签名活路径，按根文件「现状约束」跑 testnet QA（web 与 mobile 各自验）才准上生产。

## 按需指针

| 你要做的事 | 去哪 |
|---|---|
| 当前有哪些承载面、各自为什么在服务端 / 写 route | [`src/routes/AGENTS.md`](./src/routes/AGENTS.md) |
| 本地起服务 / 本地 D1 对不上 / `vars` 与 secrets 清单 / 部署 SHA | [`README.md`](./README.md) |
| 用户面（SIWE、会话、限流、迁移） | [用户后端文档](../../docs/api/user-foundation/README.md) |
| 运营台 API 与自建登录（`/api/ops/v1/*`、cookie 会话、OTP / TOTP） | [ADR-0369](../../docs/adr/0369-ops-console-public-email-otp-totp-session-instead-of-cloudflare-access.md) + [`docs/runbooks/social-moderation.md`](../../docs/runbooks/social-moderation.md) |
| 架构决策（为什么独立部署 / 跨源 / 4 Worker 拓扑） | [ADR-0083](../../docs/adr/0083-apps-server-standalone-hono-cross-origin-api.md)（部分 supersede ADR-0070 的 D1/D2/D3，D4~D6 仍有效） |
| builder 签名端点（密钥 / L2 auth / 会话门） | [ADR-0068](../../docs/adr/0068-prediction-first-party-builder-signing-endpoint.md) + `src/routes/builder/` |
| 预测公开读聚合（缓存 / 放大比） | [ADR-0072](../../docs/adr/0072-prediction-read-aggregation-bff-crypto-surface.md) + `src/routes/prediction/` |
| 补 `/server` 门导出 | `contexts/<ctx>/src/server.ts`（纯净度由 `pnpm arch:headless-purity` 守） |
| 部署 / secrets / 域名晋升 | `deploy-cloudflare-server` skill；决策判据在 `wrangler.jsonc` 顶部注释 + ADR-0064 硬闸（mainnet 先出 workers.dev、真钱冒烟绿了才绑域名） |
| 选测试层 | [ADR-0051](../../docs/adr/0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)：unit（node 池，`app.request()` 直打）为主；`*.integration.test.ts` 只盖只有真 workerd 才成立的能力（`caches.default`、D1 事务、运行时绑定） |
