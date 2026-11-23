---
name: deploy-cloudflare-server
description: API 壳（apps/server）部署到 Cloudflare 的事实地图 + 手动路径。双 Worker——testnet 由发布管线 release.yml 上 sigla-api-testnet(api.testnet.sigla.pro)（ADR-0318）/ deploy/mainnet→sigla-api-mainnet(api.sigla.pro)，只发 CI 绿的提交。与 web 部署零重合：无构建、无 postbuild、无构建期 env，换成 Builder secrets×3×每 Worker + CORS allowlist。区别于 web 壳的 `deploy-cloudflare` 与 mobile 的 `ship-testflight`。
---

# /deploy-cloudflare-server — apps/server 部署事实地图 + 手动路径

**`apps/server` 与 `apps/web` 的部署没有任何一步是共享的。** 别照着 `deploy-cloudflare` 类推：

| | `apps/web` | `apps/server` |
|---|---|---|
| 构建 | vite build + prerender + `cf:postbuild` 三步 | **无** —— `wrangler deploy` 自己 bundle |
| 构建期 env | 6 个（`vite.config.mts` + `turbo.json` 双白名单） | **0 个**（配置全在 `wrangler.jsonc` 的 `vars`） |
| 密钥 | 无 | **3 条 Builder secret，每个 Worker 各注一次** |
| D1 | 无 | `USER_DB`：testnet 绑 `sigla-users-testnet`（SIGLA-1629）；mainnet 绑 `sigla-users-mainnet`（SIGLA-1722）。`d1_databases` 不被 env 继承。迁移由发布管线接管（testnet：`release.yml` 在 Worker 上线前对全部 `d1_databases` 跑 `wrangler d1 migrations apply <BINDING> --remote`；mainnet：`deploy-mainnet.yml` 的 `deploy-advance.mjs migrate mainnet` 后快进 `deploy/mainnet`），手动只在应急时用同一条命令；部署后跑 `apps/server/scripts/users-smoke.mjs`。旧 `sigla-user-data-*` 两库属已退役的 user-data 面（#123），未使用 |
| CORS | 无（同源） | `SIGLA_ENV`（`staging` / `production`），**一个 env 一份**；白名单是 `@sigla/cors-policy` 代码常量（ADR-0222） |
| robots / 预渲染 | 有 | 无（非 UI） |

## 双 Worker 事实

| Worker | 配置 env | 自动部署来源 | 自定义域名 | workers.dev URL |
|---|---|---|---|---|
| `sigla-api-testnet` | 默认（顶层） | 发布管线 `release.yml` | `api.testnet.sigla.pro` | `sigla-api-testnet.forsigner.workers.dev` |
| `sigla-api-mainnet` | `env.mainnet` | `deploy/mainnet`（切换待大佬拍板前仍是 `main`） | `api.sigla.pro` | `sigla-api-mainnet.forsigner.workers.dev` |

- workers.dev 子域是账户级的 **`forsigner`**，不是 `sigla-api-<env>.workers.dev`。
- **`wrangler.jsonc` 刻意不写 `routes`** —— 写了会「首次 deploy 即绑域名」，破坏 mainnet「先冒烟后绑域名」的晋升闸（[ADR-0064](../../../docs/adr/0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md)）。域名绑定全走 CF dashboard。
- ⚠️ wrangler 具名 env **不继承**顶层 —— `vars` 在 `env.mainnet` 下要重声明一份。
- 拓扑与 charter 的判据见 [ADR-0083](../../../docs/adr/0083-apps-server-standalone-hono-cross-origin-api.md)；工作规则见 [`apps/server/AGENTS.md`](../../../apps/server/AGENTS.md)。

## 新建 API Worker / 新环境的清单（缺哪条 = 什么症状）

`wrangler deploy` 只带过去 `wrangler.jsonc` 里的东西。下面这几条**各自独立**，漏一条的症状彼此不像 ——
按症状反查比逐条巡检快：

| 要配的 | 在哪配 | 漏了的症状 |
|---|---|---|
| **secrets ×3**（`POLY_BUILDER_*`） | `wrangler secret put`，每 Worker 各注一次 | `/api/builder/v1/sign` **500 `signing not configured`**（🔴 要先过会话门才撞得到，无 token 的 401 证明不了） |
| **`USER_DB`**（D1 binding，`d1_databases` 不被具名 env 继承） | `wrangler.jsonc`，一个 env 一份 | `/api/builder/v1/sign` 带**形状合法**的 Bearer 回 **503 `session gate not configured`**（会话门 fail closed，ADR-0207 §8）；用户接口同样 503。无 token / 形状不对仍是 401（形状校验排在绑定检查前面）。两个 env 现都已绑定（mainnet 自 SIGLA-1722） |
| **`SIGLA_ENV`** | `wrangler.jsonc`，一个 env 一份 | 🔴 **curl 全绿的假绿** —— 只有真浏览器跨源才炸（壳侧 console CORS 报错、写路径全挂） |
| **边缘缓存** | **不用配**（在代码里，见下节） | 若 `x-sigla-cache` 头不出现：多半是打了 `*.workers.dev`（Cache API 在那里是空操作），不是漏配 |

⚠️ 这张表里**没有 zone Cache Rule** —— 那是 2026-07-27 前的错误认识，见下节。

## 🔴 危险度分级（三级，不是两级）

`wrangler.jsonc` 无 `routes` 这一点，让 mainnet 分成了两个危险度截然不同的动作 —— **别把它们当成一件事**：

1. **部署 testnet**（`cf:deploy`）：低危。staging、无真钱。
2. **部署 mainnet Worker**（`wrangler deploy -e mainnet`）：**中危，但不碰生产流量**。落地只有一个 `sigla-api-mainnet.forsigner.workers.dev`，`api.sigla.pro` 没绑就没有任何真实请求进来。这一步正是 ADR-0064 硬闸要求的路径（先出 workers.dev），不是绕过它。
3. **绑 `api.sigla.pro` → `sigla-api-mainnet`**（dashboard）：🔴 **默认拒绝**。这一步才把真钱用户的流量交出去。**除非大佬在本轮对话里显式要求，否则不执行、也不主动提议**；前置是小额真钱冒烟已绿。

### 手动部署的前置闸（①②，跑 mainnet 前必核）

```bash
# ① 工作树干净（手动部署的是磁盘产物）
test -z "$(git status --porcelain)" && echo "①干净 OK" || echo "🔴 工作树脏，拒绝"

# ② HEAD 与目标分支同步（testnet 对 origin/develop，mainnet 对 origin/main）
git fetch -q origin main && test -z "$(git log --oneline origin/main..HEAD)" \
  && echo "②与 origin/main 同步 OK" || { echo "🔴 HEAD 偏离，先走 PR"; git log --oneline origin/main..HEAD; }
```

**没有第③条 secrets 前置闸** —— 新建的 Worker 必然零 secret，`secret put` 是 deploy **之后**的步骤。

## 部署命令（从仓库根跑）

```bash
# testnet（默认 env）
pnpm -F server cf:deploy

# mainnet Worker（不绑域名 ⇒ 零流量）
pnpm -F server exec wrangler deploy -e mainnet
```

wrangler 会对默认 env 警告 `no target environment was specified` —— 配置里有具名 env 时的例行提示，要消掉就传 `--env=""`。deploy 末尾打印 workers.dev URL + `Current Version ID`，**原样贴给大佬**。

部署输出会列出全部绑定，**逐条核对**：`USER_DB` / `SIGLA_ENV`。绑错 env 会在这里露馅（比如 mainnet 打印出 testnet 的 `sigla-users-testnet` 库）。

## 🔴 Builder secrets 是 3 条

```
POLY_BUILDER_API_KEY  POLY_BUILDER_SECRET  POLY_BUILDER_PASSPHRASE
```

- **secrets 绑 Worker、不跟配置走** —— 每个新 Worker 各注一次，`wrangler deploy` 不会带过去、也不会抹掉已有的。
- 三个 `POLY_BUILDER_*` 是 Polymarket API creds。**别为了「重新取一份」去重新生成** —— 会让还在服役的旧 Worker 上那份同时失效。

```bash
cd apps/server
for S in POLY_BUILDER_API_KEY POLY_BUILDER_SECRET POLY_BUILDER_PASSPHRASE; do
  npx wrangler secret put $S            # 加 -e mainnet 注 mainnet
done
```

### 🔴 「无 token 回 401」证明不了 secrets 就位

这是本 skill 最容易自欺的一条。`routes/builder/builderRoutes.ts` 的中间件顺序是：

```
methodGate → ipRateLimit → builderSessionGate → userRateLimit → （之后才）查 POLY_BUILDER_* → 500 "signing not configured"
```

会话门（`middleware/builderSession.ts`：users 会话 Bearer，43 位 base64url，查 `USER_DB`）排在密钥检查**前面**。实测坐实：`sigla-api-mainnet` 在**零 secret** 状态下，无 token POST `/api/builder/v1/sign` 照样回 **401**。要撞出那个 500，得先拿有效 users 会话（扫码登录后的 Bearer）过了会话门。

**唯一可靠的零成本判据：**

```bash
pnpm -F server exec wrangler secret list            # 数够 3 条（-e mainnet 查 mainnet）
```

## vars 归 wrangler.jsonc 管，secrets 不归

dashboard 上能同时看到 Plaintext（`SIGLA_ENV` 等）和 Secret。区别是：

- **Plaintext vars 是 `wrangler.jsonc` 的投影** —— 只在 dashboard 改，下次 `wrangler deploy` 会**静默覆盖回配置里的值**。改 var 一律改 `wrangler.jsonc`。
- **secrets 在 wrangler 配置之外** —— deploy 不动它们，dashboard 注和 CLI 注等价。

## 🔴 边缘缓存全在代码里，zone Cache Rule 一条都不要配

**别去 dashboard 建 Cache Rule——那条路缓不了本服务的响应，配了也是空转**（2026-07-27 实测 + 文档坐实，[ADR-0084 D5 订正 6](../../../docs/adr/0084-prediction-facet-surface-server-side-narrow-query-and-counting.md)）：

> 「Cloudflare Workers **run before the cache**」（[how the cache works](https://developers.cloudflare.com/workers/reference/how-the-cache-works/)）
> cache rule「must match … the URL in the **`fetch()` request** … **not the original visitor URL/host**」（[cache × workers](https://developers.cloudflare.com/cache/interaction-cloudflare-products/workers/)）

⇒ 按 `http.host eq "api.sigla.pro"` 写的规则圈的是 eyeball 那一发，而那一发根本不过 cache。**实测**：两环境各建一条、传播完毕，`/api/prediction/v1/*` 仍整个没有 `cf-cache-status`（连 `/api/ping/v1` 都没有），同 apex 的静态壳照样 `HIT`；规则已删除。

三层各归各家，**别混着记账**：

| 层 | 落点 | 报什么头 |
|---|---|---|
| **L0 上游** | `end_date_min` 量化到 60s/10s 网格（`contexts/prediction` 的 `gammaQuery`） | 上游自己的 |
| **L1 Worker→Gamma** | `gammaClient` 的 `cf.cacheEverything` + `cacheTtlByStatus`（subrequest，**这层才归 zone cache 管**） | subrequest 的 `cf-cache-status`，不外露 |
| **L2 浏览器→Worker** | `apps/server/src/middleware/edgeCache.ts`（Cache API `caches.default`） | 自家 **`x-sigla-cache: HIT\|MISS`** |

- 🔴 **`cf-cache-status` 在 `/api/prediction/v1/*` 上永远不会出现**，拿它当验收判据 = 永远等不到。判据是 `x-sigla-cache`。
- Cache API **逐 colo、不走 Tiered Cache**，且 **`*.workers.dev` 上是空操作** ⇒ 冒烟必须打自定义域，打 workers.dev 恒 `MISS` 是正常的、不是坏了。
- 进缓存是**显式 opt-in**：只缓 200、响应必须自带 `public`、**带 `Vary` 一律不缓**。最后一条是「响应不随 `Origin` 变」那条安全前提的兜底（公开读端 ACAO 钉 `*`，见 `middleware/cors.ts`）——CF 边缘只认 `Vary: Accept-Encoding`，`Vary: Origin` 白写。
- 新建 Worker / 新环境**不需要为缓存做任何配置**：它跟着 `wrangler deploy` 走。

## 冒烟（部署后必查，构成完成判据）

**完成判据：`Current Version ID` 已打印 + 下列全绿 + URL 已贴给大佬。**

```bash
A=https://sigla-api-testnet.forsigner.workers.dev     # 或绑好域名后的 https://api.testnet.sigla.pro
curl -sS -m 25 -w "\nHTTP %{http_code}\n" "$A/api/ping/v1"
curl -sS -m 25 -X POST -H 'content-type: application/json' -d '{}' -w "\nHTTP %{http_code}\n" "$A/api/builder/v1/sign"
curl -sS -m 25 -o /dev/null -w "prediction/crypto: HTTP %{http_code}\n" "$A/api/prediction/v1/crypto"
# 边缘缓存（L2）：同一 URL 连打两次，第二次要 x-sigla-cache: HIT。⚠️ 必须打自定义域，workers.dev 恒 MISS
for i in 1 2; do curl -sS -m 30 -D - -o /dev/null "$A/api/prediction/v1/crypto/counts" \
  | grep -iE 'x-sigla-cache|^age:|cache-control|access-control-allow-origin'; done
# 公开读端不串味：无 Origin 与带 Origin 的响应头要**同样**是 ACAO `*`
curl -sS -m 30 -D - -o /dev/null -H "Origin: https://evil.example" "$A/api/prediction/v1/crypto/counts" \
  | grep -i 'access-control-allow-origin'
# CORS：合法 origin 要有 ACAO，非法 origin 要**没有** ACAO（两条都要打）
curl -sS -m 25 -X OPTIONS -H "Origin: https://testnet.sigla.pro" -H 'Access-Control-Request-Method: POST' \
  -D - -o /dev/null "$A/api/builder/v1/sign" | grep -iE 'HTTP/|access-control-allow-origin|vary'
curl -sS -m 25 -X OPTIONS -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: POST' \
  -D - -o /dev/null "$A/api/builder/v1/sign" | grep -i 'access-control-allow-origin' || echo "非法 origin 无 ACAO ✅"
```

| 断言 | 期望 |
|---|---|
| `/api/ping/v1` | 200 JSON |
| `/api/builder/v1/sign` 无 token | **401**（无 token 在 `USER_DB` 检查之前就被拒，故这条也测不出 `USER_DB` 漏绑——要看部署输出的绑定清单。**401 不代表 secrets 就位** —— 见上） |
| `/api/prediction/v1/crypto` | 200（~1MB） |
| 预检 合法 origin（`/api/builder/v1/sign`） | 204 + `access-control-allow-origin: <该 env 的壳>` + `vary: Origin` |
| 预检 非法 origin（`/api/builder/v1/sign`） | 204 但**无 ACAO** |
| `/api/prediction/v1/*` 的 ACAO | 恒 `*`，**带不带 `Origin` 都一样**（公开读端，缓存安全的前置条件）。这里出现具体 origin 或 `vary: Origin` = CORS 分派挂了 |
| `/api/prediction/v1/crypto/counts` 连打两次 | 第二次 **`x-sigla-cache: HIT`**（自定义域上）。恒 `MISS` 且打的是 `*.workers.dev` = 正常（Cache API 在那里空操作）；自定义域上恒 `MISS` 才是真问题。**`cf-cache-status` 在这条路径上永远不出现**，别拿它当判据 |
| mainnet 部署后 `sigla.pro` | 不受影响（域名没绑就没有流量） |

### `/api/ping/v1` 分不出打到了哪个 Worker

body 是 `{"ok":true,"service":"sigla-web",…}` —— `service` 字段被**逐字冻结**（`routes/ping.ts` 注释写明是迁移票的验收要求：新旧两处 curl 结果一致）。所以 `/api/ping/v1` 回 JSON 只证明「有个 Worker 活着」，证明不了是哪个。**要分辨打的是不是 API Worker，看 `Current Version ID` 或直接打 workers.dev URL。**

## 验跨源必须挑对页（否则拿到假绿）

curl 验的是「服务端愿意回」，验不了「浏览器愿意收」。真浏览器验证走 **ego-browser**（用法见 `sigla-browser` skill），但**页面要挑对**：

- 🔴 `/en-US/prediction`（浏览首页）**不打自家 BFF** —— 直连 `gamma-api.polymarket.com` + `clob.polymarket.com`。在这里验会得到「零请求、零报错」的**假绿**。
- ✅ `/en-US/prediction/<category>`（facet 面，如 `/prediction/crypto`）才走 `/api/prediction/v1/<key>`。

```bash
ego-browser nodejs <<'EOF'
const task = await taskSpace("verify prediction BFF cross-origin");
const page = task.page("p1");
await page.cdp("Runtime.enable");
await page.goto("https://testnet.sigla.pro/en-US/prediction/crypto");
await page.cdp("Network.disable");                       // 必须在 goto 之后
await page.waitForSelector("loc=css:[data-testid]", { state: "visible" });

const calls = await page.evaluate(() =>
  performance.getEntriesByType("resource")
    .filter((e) => e.name.includes("api."))
    .map((e) => `${e.name} | ${Math.round(e.duration)}ms`));

const errs = (await page.events()).filter((e) =>
  e.method === "Runtime.consoleAPICalled" || e.method === "Runtime.exceptionThrown");

console.log({ calls, errorCount: errs.length });          // 期望零 CORS 报错
await task.finish({ keep: [] });
EOF
```

判据：侧栏 facet 计数 + 卡片网格渲染出来（那些数就是跨源响应），且 console 无 CORS 错。

## 域名绑定后的排查坑

刚在 dashboard 绑完域名，curl 可能报 `Could not resolve host` —— **多半是本机 resolver 缓着之前的 NXDOMAIN**，不是没绑上。判据用权威 DNS，不是 curl：

```bash
dig +short @1.1.1.1 api.testnet.sigla.pro     # 回 CF anycast IP 就是绑好了
curl --resolve api.testnet.sigla.pro:443:<那个IP> https://api.testnet.sigla.pro/api/ping/v1
```

⚠️ zsh **不对未加引号的变量做词分割**：`R="--resolve a:b:c"; curl $R …` 会把整串当**一个** argv 传进去，报 `option ... is unknown`。curl flag 别塞变量里。

## Workers Builds（git 自动部署）

API 的 Build 项目比 web 简单得多：**没有构建期 env**（`vars` 全在 `wrangler.jsonc`），root directory 设 `apps/server`、deploy 命令 `npx wrangler deploy`（mainnet 加 `-e mainnet`）即可 —— 不存在 web 那套 `SIGLA_PUBLIC_API_BASE_URL` / `PRERENDER_PAGES` / 双白名单的雷。

**接线顺序**：手动路径全绿了再接自动化。反过来接，自动构建会在配置还没齐的时候就往上推。

**testnet = 发布管线（ADR-0318 / ADR-0334，SIG-74）**：develop push 且 `ci-ok` 绿 → ci.yml 的 `release-testnet` job 调 `.github/workflows/release.yml`：自建 runner 打产物（无部署 secret）→ 托管 runner D1 迁移 → server → strategy → bot → web 逐个 `versions upload --no-bundle --var SIGLA_RELEASE:<run id>` + `versions deploy 100%`（有待应用 DO migration 改走 `wrangler deploy`），轮询 `/version` 到新 `versionId` 并 CF API 核 active；失败按反序回退、Deployment 记 failure、发飞书。testnet 的 Workers Builds 触发器、`deploy/testnet`、`deploy-testnet.yml`、`DEPLOY_TESTNET_ENABLED` 已下线。细节与运维入口（手动回退、演练开关、漂移对账）见 `docs/agents/ci-runner.md`「testnet 发布管线」。

- 手动补推 / 重发：Actions 里对 `release.yml` `workflow_dispatch` 填 sha（选 develop；须在 develop 上且 CI 绿）。
- `/version` 全环境回 `{ ok, versionId, release }`（`version_metadata` 绑定 + 管线注入的 `SIGLA_RELEASE`），不回 git sha。手动 `cf:deploy` 不带 release → `release: null`，`release-drift.yml` 会告警，事后让管线重发一次。
- Cloudflare token 只在 `release.yml` 的托管 job 引用（`scripts/release/secrets-gate.mjs` 守）；testnet token `sigla-release-testnet`（Workers Scripts / D1 / Containers Edit 等，SIG-71）。

**mainnet = 同一条发布管线的渐进分支（ADR-0318 §5 / §6，SIG-85）**：Actions 里对 `release.yml` 选 **main** 分支 Run，`network=mainnet` 填 sha（须在 main、`ci-ok` 绿、nightly 不红）。server → strategy → bot 按序 10% → 观察 15 分钟 → 50% → 15 分钟 → 100%，web 最后 100%；观察窗按 Sentry `release` 比新旧版本（关键路径 span 失败率 / 未处理错误率 / SLO 告警，阈值在 `release.targets.json` 的 `canary` 段），越线反序回退 + Deployment failure + 飞书。DO 生命周期变更须勾 `allow_do_lifecycle`。手动回退：`action=rollback` + `rollback_to=<Deployment id>`，前滚 = 重发新提交。判据可本地离线算：`node scripts/release/canary.mjs --evaluate --network <n> --new <release> --old <release>`。
旧部署门 `deploy-mainnet.yml`（快进 `deploy/mainnet` → Builds）在 release.yml mainnet 首发走通前仍在，之后删；首发前别手推 `deploy/mainnet`。

## 已知存量（冒烟时会撞到，别误判成部署失败）

- **`/api/prediction/v1/tech` 恒 502** —— 迁移前的旧宿主 Worker 打同一路径也是 502（`crypto` 两边都 200），是存量债。
- **`/api/prediction/v1/*` 慢**（`crypto` 实测 ~4.7s）—— 上游放大比造成的存量性能债。
