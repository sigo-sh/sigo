---
name: deploy-cloudflare
description: web 壳（apps/web）部署到 Cloudflare 的事实地图 + 应急手动路径。双环境——testnet 由发布管线 release.yml 上 sigla-testnet(staging,noindex)（ADR-0318）/ deploy/mainnet→sigla-mainnet(生产,sigla.pro,可收录)，只发 CI 绿的提交。**日常发布走发布管线 / 部署门，不用本 skill**；本 skill 只在应急手动上 staging、或大佬显式要求应急手动上生产时用。三步 build:web→cf:postbuild→cf:deploy。区别于 mobile 的 `ship-testflight`。
---

# /deploy-cloudflare — web 部署事实地图 + 应急手动

**先认清一件事：`apps/web` 的日常部署不经过这个 skill。** testnet：develop 的 CI `ci-ok` 绿 → ci.yml 的 `release-testnet` job 调 `release.yml`（ADR-0318 / ADR-0334）：自建 runner 以 `apps/web/release-env/testnet.json` 的变量构建 + `cf:postbuild`，托管 runner 在 server / strategy / bot 之后 `versions upload` 上线 web，确认 `/version.json` 的 release 后记 GitHub Deployment，失败自动回退；testnet 的 Workers Builds 触发器与 `deploy/testnet` 已下线（SIG-74）。mainnet 走同一条 `release.yml`（选 main 分支 Run、`network=mainnet`）：Worker 渐进 10 / 50 / 100 + Sentry 判据自动回退，web 最后 100%（ADR-0318 §5 / §6，SIG-85，入口与回退见 `deploy-cloudflare-server` skill「部署管线」节）；release.yml mainnet 首发走通前旧部署门 `deploy-mainnet.yml`（快进 `deploy/mainnet` → Builds）仍在。本 skill 只覆盖**两种手动例外**：应急手动上 staging，或大佬**显式要求**的应急手动上生产。

**手动构建变量**：testnet 用 `node scripts/build-web-ci.mjs --network testnet --postbuild`（与发布管线同一份变量）；`cf:postbuild` 缺 `SIGLA_PUBLIC_API_BASE_URL` 直接失败（CSP 会漏 API origin）。手动上 testnet 会造成与最近成功发布不一致，`release-drift.yml` 会告警——事后推一次 develop 或手动 dispatch `release.yml` 回到管线版本。

> ⚠️ **当前接线状态（2026-07-23）**：mainnet Worker `sigla-mainnet` 已存在、已手动部署过一次并真钱冒烟通过（票 06/07）；但 **Workers Builds 的 main→mainnet 自动部署项目、`sigla.pro` 域名绑定尚未接线（票 08 未完成）**。在票 08 落地前，mainnet 的唯一部署路径就是本 skill 的「应急手动」——即此刻它不是「应急」而是「唯一」。票 08 完成后本节应改为「自动为主、手动应急」。

## 双环境事实

| Worker | 默认 env？ | 自动部署来源 | 自定义域名 | robots | workers.dev URL |
|---|---|---|---|---|---|
| `sigla-testnet` | 是（默认） | —（发布管线 `release.yml`） | `testnet.sigla.pro` | **noindex** | `sigla-testnet.forsigner.workers.dev` |
| `sigla-mainnet` | `env.mainnet` | `deploy/mainnet`（切换待大佬拍板前仍是 `main`） | `sigla.pro`（+ `www` 301） | **可收录** | `sigla-mainnet.forsigner.workers.dev` |

- 两 Worker 只差 `name`；`assets`（`dist/client` + SPA 回退）两 env 各声明一份（`wrangler.jsonc`，具名 env 不继承顶层）。运行时 `vars` 已全部随服务端面搬去 `apps/server`。
- ⚠️ workers.dev 子域是 **`forsigner`**（账户 workers.dev 子域），不是 `sigla-<env>.workers.dev`。自定义域名走 CF dashboard 绑定，**不在 `wrangler.jsonc` 写 routes**（写了会「首次 deploy 即绑域名」，破坏 mainnet「先冒烟后绑域名」的晋升闸）。
- 这是**纯静态资源站**（无 Worker 脚本，ADR-0083 D2）：全部请求由 Static Assets 直服 / SPA 回退。**`/api/*` 不在本站**——服务端面是独立的 `apps/server` Worker（另一个 origin，见下「API 面已搬走」）。

## 🔴 手动部署的危险度分级（护栏，不是提醒）

**手动 deploy 会把你本地工作树的构建产物直接推上线，绕过分支保护、绕过 develop→main 晋升闸、绕过冒烟。** 危险度按环境分两级，**执行前先判在哪一级**：

- **手动上 testnet**（`cf:deploy`，默认 env）：低危。staging 本就 noindex、无真钱。大佬要「手动发个 staging 验一下」时可直接跑三步。
- **手动上 mainnet**（`wrangler deploy -e mainnet`）：🔴 **默认拒绝**。这一步把本地产物推给**真钱用户**。**除非大佬在本轮对话里显式说了「应急手动上生产 / emergency deploy mainnet」这类话，否则不执行、也不主动提议**——日常上生产的正解永远是 `develop→main` PR。

### 手动上 mainnet 的强制前置闸（三条全绿才允许跑）

大佬显式要求应急手动上 mainnet 时，**先机器化核验这三条，任一不过就停下报告、不部署**：

```bash
# ① 工作树必须干净（手动 mainnet 部署的是磁盘产物——脏工作树 = 把未提交的东西推给真钱用户）
test -z "$(git status --porcelain)" && echo "①干净 OK" || { echo "🔴 工作树脏，拒绝手动上生产"; }

# ② HEAD 必须与 origin/main 同步（否则你推的是一个 main 上不存在、无人 review 的版本）
git fetch -q origin main && \
  test -z "$(git log --oneline origin/main..HEAD)" && echo "②与 origin/main 同步 OK" || \
  { echo "🔴 HEAD 领先/偏离 origin/main，拒绝——先把代码走 PR 进 main"; git log --oneline origin/main..HEAD; }

# ③ 目标 env 的 API Worker Builder secrets 已注（缺则 /api/builder/v1/sign 上线即 500）
pnpm -F server exec wrangler secret list -e mainnet   # 须见 3 条 POLY_BUILDER_* secret
```

判据说清楚：①②是「你推的东西 = main 的真相」，绕过它俩，手动部署就成了绕过 review 把任意本地代码送上真钱生产的后门。③是「站点上线即可用」。**这三条不是可跳的礼节，是护栏本身。**

## 三步命令（全从仓库根跑）

### testnet（staging）

```bash
# 1. 构建（testnet 传 PRERENDER_PAGES=0，见下「prerender」）
ASSET_BASE=/ NETWORK=testnet PRERENDER_PAGES=0 SIGLA_PUBLIC_API_BASE_URL=https://api.testnet.sigla.pro pnpm build:web
# 2. post-build：_shell.html→index.html（SPA 回退）+ 写 _headers/robots（noindex + Disallow:/）
NETWORK=testnet pnpm -F web cf:postbuild
# 3. 推 Cloudflare（默认 env = sigla-testnet）
pnpm -F web cf:deploy
```

### mainnet（生产，🔴 仅应急、且过了上面三条前置闸）

```bash
# 1. 构建（mainnet 绝不传 PRERENDER_PAGES=0——预渲染全开）
ASSET_BASE=/ NETWORK=mainnet SIGLA_PUBLIC_API_BASE_URL=https://api.sigla.pro pnpm build:web
# 2. post-build：mainnet 分支——保留生产 robots.txt + sitemap，跳过 noindex
NETWORK=mainnet pnpm -F web cf:postbuild
# 3. 推 mainnet Worker
pnpm -F web exec wrangler deploy -e mainnet
```

`cf:deploy` / `wrangler deploy -e mainnet` 末尾打印 workers.dev URL 与 `Current Version ID`——**原样贴给大佬**。首次对某 env 部署时 wrangler 会提示 `workers_dev`/`preview_urls` 未在配置里声明、按默认启用（冒烟期需要 workers.dev，保持默认即可）。

## 冒烟（部署后必查，按环境**反向断言**，构成完成判据）

**唯一完成判据：`Current Version ID` 已打印 + 下列按环境断言全绿 + URL 已贴给大佬。** 构建绿 ≠ 部署完成。

```bash
U=https://sigla-<env>.forsigner.workers.dev        # env = testnet 或 mainnet
curl -sS -m 20 -o /dev/null -w "root: HTTP %{http_code}\n" "$U/"
curl -sS -m 20 -I "$U/" | grep -i 'x-robots-tag' || echo "(无 x-robots-tag)"
curl -sS -m 20 "$U/robots.txt" | sed -n '1,2p'
curl -sS -m 20 -w " ← 本站 /api/ping/v1（应回 SPA 壳 HTML，本站已无 server 面）\n" -o /dev/null "$U/api/ping/v1"
# API 面在另一个 origin：testnet=https://api.testnet.sigla.pro，mainnet=https://api.sigla.pro
A=https://api.testnet.sigla.pro
curl -sS -m 20 "$A/api/ping/v1"   # 应回 JSON {"ok":true,…}
```

按环境**反向**判：

| 断言 | testnet 期望 | mainnet 期望 |
|---|---|---|
| `root` | 200 | 200 |
| `x-robots-tag` | **有** `noindex, nofollow` | **无**（有 = robots 分支配错，生产被挡收录） |
| `/robots.txt` | `Disallow: /`，**但只在 workers.dev 上成立**（见下） | `Allow: /`（+ sitemap 引用） |
| 本站 `/api/ping/v1` | **200 且是 HTML**（SPA 回退，本站已无 server 面；不是 JSON）| 同左 |
| API origin `/api/ping/v1` | 200 JSON | 200 JSON |

- trade 页 `curl $U/en-US/trade/BTC-USDC` 回 **307**（trailing-slash 规范化跳转）是正常，非错误。
- 🔴 **`/robots.txt` 的 `Disallow: /` 在自定义域名上永远不会绿。** 实测：`sigla-testnet.forsigner.workers.dev/robots.txt` 回我们的产物（`Disallow: /`），而 `testnet.sigla.pro/robots.txt` 回的是 **Cloudflare zone 层托管的那份**（Content Signals Policy + `Allow: /`）—— CF 在自定义域名上接管了这个路径，盖掉源站。**要验这条就打 workers.dev。** 防线本身没破：真正阻止**索引**的是 `X-Robots-Tag: noindex, nofollow` header（走 `_headers`，Workers Assets 直服、未被劫持），robots.txt 的 `Disallow` 只阻止**抓取**。
- `/api/builder/v1/sign` 的冒烟打 **API origin**（testnet `api.testnet.sigla.pro` / mainnet `api.sigla.pro`，不是本站）：无 token POST → **401** `unauthorized`（users 会话门，ADR-0207 §8）= 门控生效。带形状合法的 Bearer 回 **503** `session gate not configured` = 该 env 没绑 `USER_DB`（两个 env 都应已绑定，出现即配置回归）。
  🔴 **但 401 证明不了 API Worker 的 secrets 已注** —— 会话门排在密钥检查前面，实测零 secret 也回 401。要验 secrets 见 [`deploy-cloudflare-server`](../deploy-cloudflare-server/SKILL.md)（判据是 `wrangler secret list` 数够 **3** 条）。

## API 面已搬走（本 skill 只管 web 壳）

`/api/*` 全部住在 **`apps/server`**（独立 Hono Worker `sigla-api-<env>`，ADR-0083）——`apps/web` 已回归纯静态、不再有 `main`/`run_worker_first`/D1/ratelimits。部署 API Worker、注 secrets、绑 `api.<env>.sigla.pro` 域名，**全走 [`deploy-cloudflare-server`](../deploy-cloudflare-server/SKILL.md) skill**（+ [`apps/server/AGENTS.md`](../../../apps/server/AGENTS.md)），不在本 skill 范围内。那边与这边**没有任何一步共享**：无构建、无 postbuild、无构建期 env，换成 3 条 Builder secret × 每 Worker + CORS allowlist。

对 web 壳唯一的连带影响是**构建期必须带 `SIGLA_PUBLIC_API_BASE_URL`**（见下表）：漏配时 `vite.config.mts` 的闸直接让生产构建失败——刻意的，因为漏配上线就是整站 `/api/*` 静默失效。

## 构建 env（每个都别省）

| env | testnet 值 | mainnet 值 | 为什么 |
|---|---|---|---|
| `ASSET_BASE` | `/` | `/` | CF 同源托管。**必传**（vite `base` + 运行时 `assets.ts` 同源此值）。 |
| `NETWORK` | `testnet` | `mainnet` | 构建期锁定的唯一网络真相（vite `define` 编进 bundle）；一翻，`NetworkConfig` 全套 HL 端点跟着切。 |
| `PRERENDER_PAGES` | `0` | **不传** | 只管 **8 个 trade 页**：testnet 摘掉、mainnet 全开。⚠️ `/` marketing landing **恒预渲染、不受它管**（ADR-0098 D6）。 |
| `SIGLA_PUBLIC_API_BASE_URL` | `https://api.testnet.sigla.pro` | `https://api.sigla.pro` | 跨源 API origin（ADR-0083）。**生产构建缺它即 fail**（`vite.config.mts` 的闸）——漏配上线 = 整站 `/api/*` 静默 404。 |

> 构建期 env 必须同时进两处白名单才送得到 vite：`apps/web/vite.config.mts` 的 `ENV_WHITELIST` + `turbo.json` build task 的 `env`（turbo strict 会 strip 未声明的 env，实测坐实——ADR-0064 Addendum）。机器闸 `pnpm build-env:allowlist` 兜底二者对齐。

## 🚩 prerender：为什么 testnet 传 `PRERENDER_PAGES=0`、mainnet 不传

vite build 秒过，坑在其后的 TanStack Start **prerender**：默认并发（= CPU 数）会让 8 个 trade 页**同时 burst 打 HL `/info`**，被 reset 的连接抛出 loader **未捕获 rejection**，杀 node 进程 → `dist/client` 连 `_shell.html` 都不落地 = 产物不可部署（概率性复现）。

- **testnet 传 `PRERENDER_PAGES=0`**：摘掉这 8 页——staging 本就 noindex、trade 页首屏纯 SEO 资产价值为 0，摘掉零损失且构建彻底不依赖 HL。**别为「页面全一点」加回来**。
- **mainnet 不传（预渲染全开）**：生产要 trade 页 SEO。并发崩已根治（`vite.config.mts` 的 `prerender.concurrency:1` 串行消 burst + `retryCount:2` + `failOnError:false` 单页失败回退 SPA 壳）。
- 🔴 **`/` marketing landing 不在这个开关管辖内**（ADR-0098 D6）：它恒预渲染，因为预渲染期一次 HL 都不打（行情是客户端岛），本节要防的 burst 与它无关。两个环境的 `/` 因此同构。
  产物落点：**landing 在 `dist/client/landing/index.html`**，根 `index.html` 仍是 SPA 回退壳（那条路径伺候整个 app URL 空间，不动）；`/` → `/landing/` 由 **Worker 侧的 rewrite** 接（ADR-0098 D5）。
  ⚠️ **别再试 `_redirects` 的 200 代理**——2026-08-16 staging 两次实测，两种写法都退化成 3xx 并改写浏览器 URL（目标 `/_shell.html` → `307 /_shell`，深链全废；目标 `/landing` → `307 /landing/`，首页 URL 变）。CF 文档标 ✅ 但实际不支持。

构建日志的正常值：**mainnet `Prerendered 10 pages`**（8 trade + `/` + SPA 壳的 mask 路径）、**testnet `Prerendered 2 pages`**（`/` + mask）。

若哪天 mainnet 只打印 `Prerendered 2 pages`（或 testnet 打印 10 pages）→ turbo 又吞了 `PRERENDER_PAGES`，查 `turbo.json` build task 的 `env` 白名单是否含它。

每次 `pnpm build:web` 之后 `postbuild` 会自动跑 `scripts/assert-landing-prerender.mjs`（**无跳过分支**）：断 `landing/index.html` 含真 hero 文案 + SEO meta、`_shell.html` 反过来停在 BootFallback。它红了别绕过——那说明 `/` 悄悄退化成了 CSR 空壳。

## 🚩 部署后必跑：三条反向断言（`_redirects` 只能在 CF 上验）

本地与 e2e 都观察不到 CF 的 `_redirects` / `html_handling` 行为。**每次部署到新环境后**（`<origin>` = `https://testnet.sigla.pro` 或 `https://sigla.pro`）：

```bash
B=<origin>
# 1. `/` 是 landing，不是引导占位
curl -s "$B/" | grep -q "Trade everything." && echo "1 ✅" || echo "1 ❌"
# 2. 深链原地 200 拿到 SPA 壳——不许出现 3xx / location（第一版设计就死在这条）
curl -s -o /dev/null -w "2 status=%{http_code} location=%{redirect_url}\n" "$B/en-US/portfolio"
# 3. 静态资源没被代理成 HTML
curl -s -o /dev/null -w "3 type=%{content_type}\n" \
  "$B$(curl -s "$B/" | grep -o '/assets/[A-Za-z0-9_-]*\.js' | head -1)"
```

期望：`1 ✅` · `2 status=200 location=`（空）· `3 type=text/javascript`。
