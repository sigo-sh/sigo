# Sigla Web

Sigla 的**响应式 Web 壳**——路由 / 全局 layout / providers 组合 / 跨 context 拼页 + 全部 web JSX 渲染器。业务内核不在这里，在 `contexts/*` + `packages/shared-kernel`（见根 [`ARCHITECTURE.md`](../../ARCHITECTURE.md)）。

> 🔴 **动代码前先读 [`AGENTS.md`](./AGENTS.md)**——本壳的唯一权威操作手册（目录五桶判据、UI 硬规则、机器闸、收尾校验）。本文只管「怎么跑起来」。

## 跑起来

在**仓库根**执行：

```bash
pnpm install
pnpm dev                 # 默认 SIGLA_DEV_BACKEND=remote：只起 Vite(:7001)，API / Bot 打 staging
SIGLA_DEV_BACKEND=local pnpm dev   # Vite + 本地 apps/server(:8787) + apps/bot(:8788)
```

只跑 web 壳：

```bash
pnpm --filter web dev
```

⚠️ **web 与后端是跨源的**（dev 与 prod 同构，vite **不**代理 `/api/*`，ADR-0083）。后端由 `SIGLA_DEV_BACKEND=remote|local` 成对决定 API + Bot origin（SIGLA-1843，见 `.env.example`）；`local` 下只起 web 不起 Worker，所有 `/api/*` 调用都会失败。

换端口走 `SIGLA_WEB_PORT` / `SIGLA_API_PORT` / `SIGLA_BOT_PORT`；本地 / staging Worker 的 CORS 放行 localhost 任意端口（ADR-0222），无需同步 allowlist。

## 常用命令

在 `apps/web/` 下（或根目录加 `--filter web`）：

```bash
pnpm build               # 生产构建（postbuild 会断言 landing 预渲染产物）
pnpm preview             # 本地预览构建产物
pnpm check-types         # tsc -b（全仓类型覆盖走根 `pnpm typecheck`）
pnpm lint                # prettier + eslint --fix
pnpm test                # vitest 单元 + 集成
pnpm test:coverage
```

E2E（Playwright）：

```bash
pnpm e2e                 # 确定性层（含钱包 project）
pnpm e2e:ui              # 带 UI 调试
pnpm e2e:testnet-read    # 对 testnet 的只读 parity
pnpm e2e:testnet-write   # 对 testnet 的写路径（会真下单）
```

i18n（Lingui，单一源 catalog，ADR-0332）：`src/locales/lingui/*.po` 是 `packages/i18n-catalog` 生成的，不手改。在仓库根跑：

```bash
pnpm i18n:extract        # 抽取到源 catalog + 按壳生成两壳 .po
pnpm i18n:check          # extract + split 后有 diff 即红（漏抽取 / 手改生成物）
```

🔴 **加 / 删语言只改 `packages/i18n-locales` 一处**（ADR-0094 声明式 registry），别动这里。

## 部署

**日常发布走 git 晋升自动部署**，不手动跑命令：

| 分支 | Worker | 域名 |
|---|---|---|
| `develop` | `sigla-testnet` | staging（noindex） |
| `main` | `sigla-mainnet` | [sigla.pro](https://sigla.pro)（生产，可收录） |

应急手动路径见 `deploy-cloudflare` skill。壳是**静态 SPA**，不做 SSR（ADR-0064）。

## 技术栈

React 19 · Vite · TanStack Router（文件路由，`routeTree.gen.ts` 自动生成）· TanStack Query · Zustand · Tailwind CSS v4 · [`@sigla/uikit`](../../packages/uikit)（shadcn/Radix 原语）· [`@sigla/widgets`](../../packages/widgets) · Lingui · viem · Playwright · Vitest。

**UI 组件一律走 `@sigla/uikit` / `@sigla/widgets`**，不自建原语——规则在 [`AGENTS.md`](./AGENTS.md)。

## 目录结构

见 [`AGENTS.md` 的「目录结构（ADR-0053 职责五桶）」](./AGENTS.md)——`routes/` `boot/` `pages/` `layout/` `account/` `platform/` 各自的判据、区块内部约定、以及四道机器闸（`arch:dir-shape` / `arch:thin-routes` / `package-by-feature` lint / colocate 测试）都在那里，此处不重复。
