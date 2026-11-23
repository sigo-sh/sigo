---
status: accepted
date: 2026-07-11
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0308-ci-owns-quality-gates-local-keeps-irreversible-checks
codified_in: []
---

# web 部署迁 Cloudflare 为唯一平台 + 双环境（`main`=mainnet 生产 / `develop`=testnet staging），退役 docker/S3

## Status

accepted（2026-07-11，grill-with-docs 产出）。扩展并正式化此前只做 testnet staging 的 `deploy-cloudflare` skill（testnet-only 现状 → 双环境生产级）。**退役** docker/S3 生产链路（`pnpm deploy` / `docker-compose.yml` / `Dockerfile`）。承接 Workers Builds Git 自动化（本仓 testnet 项目已接）。执行清单见 [`.scratch/web-cloudflare-mainnet/CHECKLIST.md`](../../.scratch/web-cloudflare-mainnet/CHECKLIST.md)。

## 背景

`apps/web` 此前有两条部署路径并存：

- **testnet staging**：Cloudflare Workers Static Assets（站点 `sigla-testnet`，noindex），`deploy-cloudflare` skill 三步（`build:web`→`cf:postbuild`→`cf:deploy`），近期接上 Workers Builds Git 自动化（push `main` 自动构建）。
- **生产**：`pnpm deploy` 的 docker/S3（`docker-compose.yml` 的 `edegx-web` 容器 + 资源托 `s3.sigla.pro`）。

现在要上**真·对外 mainnet 生产**（真实用户、真金交易、可被搜索引擎收录、正式域名）。核心张力：「mainnet」（HL 网络）与「production」（部署层级/受众）是两个正交轴——本决策要的是 **(mainnet 网络 × 对外生产受众)**，而非「mainnet 数据的内部预览」。同时确认 CF 已能承载生产级需求，docker/S3 无保留价值。

`NETWORK` 是构建期锁定的唯一网络真相（vite `define` 编进 bundle）：`appNetwork` 一翻，`NetworkConfig.ts` 里 HL 全套端点（API/WS/bridge 合约/USDC 地址/Arbitrum RPC/explorer）自动切换。故「一次构建只服务一个网络」是既有事实，双环境 = 两次构建 = 两个 Worker。

## 决策

### 1. Cloudflare 成 web 唯一部署平台，docker/S3 退役

删 `docker-compose.yml`、`Dockerfile`、根 `package.json` 的 `deploy` script；`vite.config.mts` 的 `assetBase` 去掉 `https://s3.sigla.pro/` 默认分叉，一律同源 `/`（CF 托管资源与站点同源）。S3 桶本体手动清（账户侧），无回滚窗口。

### 2. 双环境 = 两个 Worker，单 `wrangler.jsonc` + `env.mainnet`

| Worker | 分支 | 域名 | robots |
|---|---|---|---|
| `sigla-mainnet`（`env.mainnet`） | `main` | `sigla.pro`（+ `www` 301 跳裸域） | index（可收录）|
| `sigla-testnet`（默认 env） | `develop` | `testnet.sigla.pro` | noindex |

两 Worker 差异只在 `name` + 自定义域名 `routes`（`custom_domain: true`）；`assets`（`dist/client` + SPA 回退）共用。

### 3. 分支模型：`main`=生产（分支保护）+ `develop`=staging，`develop→main` PR = 晋升闸

功能分支 → `develop`（自动上 testnet 验）→ 验过 PR 合 `main`（分支保护，绿灯才能进）→ 上真钱生产。`develop→main` 的合并**本身就是「晋升到生产」这个动作**，天然满足 CLAUDE.md「签名活路径须验过才上生产」。`main`=生产 是行业通用约定（main 即生产真相源），优于「迁就现状让 main 继续跑 testnet」的折中。**前提硬约束：`main` 必须开分支保护**——否则「任何进 main 的东西即刻推给真钱用户」从优点变火药桶。

### 4. Workers Builds（CF 原生）而非 GitHub Actions

两个 Workers Build 项目分别 watch `main`/`develop`，CF 账户内鉴权、**零 token**、零 yaml 维护。GH Actions 的唯一实质优势（部署前质检闸）在此不成立：本仓质检已在 pre-commit/pre-push 上游拦，且「PR 质检」可作为**与部署解耦**的独立 workflow 后补（那才是 GH Actions 在本仓的正确用法），不该为它把部署也搬过去。

### 5. 构建期 env 走 Workers Builds「Build variables」，**非** wrangler `vars`

`NETWORK`/`PRIVY_APP_ID`/`ASSET_BASE`/`PRERENDER_PAGES`/`CHAIN_RPC_URL_42161` 是**构建期**变量（vite `define`），必须设为各项目的 Build variables（dashboard，构建时喂）；wrangler `vars` 是 Worker 运行时变量，对纯静态资源站无用、也喂不到 vite。mainnet 必配四件套 `NETWORK=mainnet` / `PRIVY_APP_ID=<mainnet app>` / `ASSET_BASE=/` +（生产可靠性）专用 Arbitrum RPC `CHAIN_RPC_URL_42161`。其余（CCTP/WS_HOST）按 `appNetwork` 正确回退，不配即对。

### 6. `cf-postbuild.mjs` 按 `NETWORK` 分支 noindex/robots

SPA 回退（`_shell.html→index.html`）两网络共用；robots 分支——`testnet` 照旧写 `X-Robots-Tag: noindex` + `Disallow: /`；`mainnet` 跳过 noindex 头、写生产 `robots.txt`（`Allow: /` + sitemap 引用，接 `gen:sitemap`）。

### 7. 生产开 prerender + 根治并发崩；testnet 传 `PRERENDER_PAGES=0`

> ⚠️ 本节这一条已被 [ADR-0098](./0098-web-root-marketing-landing-ssg-prerender-escape-hatch.md) D6 **部分**修订：`PRERENDER_PAGES` 从此**只管 8 个 trade 页**，`/` marketing landing 恒预渲染（它预渲染期一次 HL 都不打，本节要防的 burst 与它无关）。本节其余内容不变。

生产要 trade 页 SEO，故 mainnet **不传** `PRERENDER_PAGES=0`（预渲染全开）。前置**根治**已知的「预渲染默认并发 burst 打 HL `/info` → 未捕获 rejection 杀 node → 产物落不了地」崩构建：① 串行化预渲染（`--concurrency 1`）消 burst；② loader HL 取数加重试+退避、杜绝未捕获 rejection，仍失败则该页**回退 SPA 壳 + 响亮 warning**（不静默跳、不把生产上线耦死在 HL 可用性上）。testnet 无 SEO 价值继续传 `0`。

### 8. 客户端 key 安全靠来源 allowlist，非隐藏

Alchemy RPC 是客户端 key，必被编进公开 bundle（CF「Encrypt」只挡 dashboard 视图）。防滥用 = Alchemy dashboard 配 domain allowlist 限 `sigla.pro`；Privy 同理 allowed origins 加 `sigla.pro`/`testnet.sigla.pro`。

## 考虑过的方案

- **一个 Worker 塞两环境**：Workers「non-production branch previews」只是同一 Worker 的临时预览版本（同一套 env/NETWORK），做不出「换 NETWORK 的独立站」。弃。
- **`main`=staging + 新建 `production` 分支**：迁就「现状 main 跑 testnet」的折中，`production` 分支别扭，违背 main=生产的通用约定。弃。
- **main 双出（同代码同推 testnet+mainnet）**：真钱无独立晋升闸，违背 QA 硬约束。弃。
- **GitHub Actions 承部署**：要 token/维护 yaml；其质检优势与部署可解耦、后补更佳。弃（部署用 Workers Builds）。
- **生产也传 `PRERENDER_PAGES=0`**（丢 SEO 换构建稳）：与「不留债」相悖，预渲染崩该根治而非绕过。弃。

## 后果

- **`main` 进任何东西 = 真钱生产**：分支保护是安全前提，非可选。
- **首次真钱冒烟是硬闸**：testnet 验过 ≠ mainnet 验过。mainnet 项目先出 `sigla-mainnet.workers.dev`、人肉真钱小额走通 登录→approveAgent→approveBuilderFee→下单→入金/出金 后，才绑 `sigla.pro` 正式域名。
- **prerender 根治是生产上线前置**：不根治则生产构建概率性失败。
- **上线前必办**（跨系统、代码管不到）：Privy mainnet app allowed origins 加 `sigla.pro`；Alchemy allowlist 限 `sigla.pro`；`sigla.pro`/`www`/`testnet.sigla.pro` 三条 CF 域名 & 301；`main` 分支保护；testnet 项目改 watch `develop`。清单见 [`.scratch/web-cloudflare-mainnet/CHECKLIST.md`](../../.scratch/web-cloudflare-mainnet/CHECKLIST.md)。
- `deploy-cloudflare` skill 需更新：从「testnet-only 手动三步」扩为「双环境、自动部署为主、手动应急」。

## Addendum（2026-07-23，落地实测订正/补充）

> 用 Addendum 而非新开 ADR：以下是对本决策的订正与补充，非新方向（[ADR-0007](./0007-bounded-context-per-package-vertical-slice.md) 有 Addendum 处理同型情况的先例，避免双份真相源）。**本 ADR 立于 2026-07-11，早于 [ADR-0068](./0068-prediction-first-party-builder-signing-endpoint.md)**——写它时仓里还没有 Worker、没有 wrangler secret，`wrangler.jsonc` 还是「无 `main` 的纯静态」。故 §5「构建期 env 走 Build variables」漏掉**运行时 secret**这整个维度，纯属时序所致。以下按 SIGLA-10 各票实测补齐。

### A1. 运行时 secret 维度（补 §5——它只覆盖了构建期 env）

`apps/web` 现带一个第一方 Worker（ADR-0068，`POST /api/builder/sign`）。除构建期 env 外，还有两类 **per-env 运行时**配置：

- **secrets（机密）**：`POLY_BUILDER_API_KEY` / `POLY_BUILDER_SECRET` / `POLY_BUILDER_PASSPHRASE`，`wrangler secret put <NAME> -e <env>`，**每 env 各注一次**，不进 bundle、不进 `wrangler.jsonc`。缺任一条 → `/api/builder/sign` 上线即 500。新建 env（首次上 mainnet）时最易漏。
- **`PRIVY_APP_ID`（公开 var）**：双重身份——构建期 var（客户端 SDK 用）**同时**是运行时 var（`wrangler.jsonc` 的 `vars`，会话门的期望 `aud` + JWKS 定位）。同一 env 两处**必须同值**，否则全体用户 token `aud` 对不上 → 全线 401。具名 env 不继承顶层 `vars`，`env.mainnet.vars` 须单独声明。

**凭证决策：mainnet 与 testnet 共用同一把 builder 凭证。** 判据：`appNetwork` 在整个 `contexts/prediction` 一次不出现——Polymarket 端点不随 `NETWORK` 切换；testnet 站本就在打真实 Polymarket、本就持生产凭证，上线前后暴露面无变化。另铸一把仅带配额与轮换粒度隔离，**不含归因隔离**（builder fee 走链上 `POLYMARKET_BUILDER_CODE`，与 API key 无关）。「mainnet 独立凭证」记为跟进项（见 A5）。

### A2. 构建期 env 双白名单 + 机器闸（补强 §5）

构建期 env 送到 vite 有**两道**必经白名单，缺任一即被静默丢弃：`apps/web/vite.config.mts` 的 `ENV_WHITELIST`（vite `define` 注入）**与** `turbo.json` build task 的 `env`。**实测坐实 turbo（strict env mode）会静默 strip 未在 build task `env` 声明的变量**（票 01）——这是**已修复的真实缺口**，不是假想约束：修复前 `POLYMARKET_BUILDER_CODE` / `CHAIN_RPC_URL_42161` 等被 turbo 剥掉，表现为「单子照常成交但 builder 归因为空」「生产 RPC 静默回退到公共默认」这类不报错的失败。机器闸 `pnpm build-env:allowlist`（+ fixtures）兜底二者对齐（票 02）。

### A3. Privy 会话门是绑域名前置（补 §决策 8，兑现 ADR-0068 跟进项）

`/api/builder/sign` 受 Privy 会话门控（票 03）：**无 Origin 裸请求 → 403**（同源/CSRF 守卫）；**同源无 token → 401**（会话门）；**配置缺失（无 `PRIVY_APP_ID` / 无 secret）→ 500 fail-closed**（绝不 fail-open 成「谁都能签」）。ADR-0068 里记的「会话门」跟进项至此兑现。真钱冒烟（票 07）已验证门控没把已登录用户挡在外面。

### A4. `sigla-mainnet` 实际接线（补 §后果，照票 06/07 实录）

- Worker `sigla-mainnet` 已建（首条 `wrangler secret put -e mainnet` 顺带创建）、已手动部署一次（Version `a7f8fb55`）、真钱小额冒烟全绿（票 07：HL 登录双路/approveAgent/approveBuilderFee/下单/入金/出金 + Polymarket Enable Trading/下单/撤单/归因非空 + robots 反向断言）。mainnet 全新 Worker + 全新 secret + 全新 Build variables 三层均验证覆盖。
- ⚠️ **尚未完成（票 08）**：`main`→`sigla-mainnet` 的 Workers Builds 自动部署项目、`sigla.pro` 域名绑定、`main` 分支保护、testnet 项目改 watch `develop`。**票 08 落地前 mainnet 的唯一部署路径是手动**（`deploy-cloudflare` skill 应急分支）。
- 实测出入：workers.dev 子域是 **`forsigner`**（`sigla-mainnet.forsigner.workers.dev`），非各执行稿默想的 `sigla-mainnet.workers.dev`——直接决定 Alchemy domain allowlist / Privy allowed origins 的填值；`wrangler deploy` 默认启用 `workers_dev` + `preview_urls`（配置未声明时按默认开）。

### A5. 跟进项：mainnet 独立 builder 凭证

记为跟进，不在本次上线。两处未实测：① Polymarket 是否允许一个 builder 多铸 API key；② 独立凭证的权限边界。且需 ops 动 builder signer 私钥。当前共用凭证的暴露面分析见 A1。
