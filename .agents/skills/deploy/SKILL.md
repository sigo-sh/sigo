---
name: deploy
description: 把 Sigo Web 静态工作台和 Relay Worker 发布到自有 HTTPS 托管/Cloudflare，并做部署后核验与回退。触发场景：大佬明确要求上线或更新 Web 站点/中继、配置 SIGO_WEB_ORIGIN / SIGO_SERVICE_ORIGIN、设置 better-auth 与 OAuth secrets、排查「跨网连不上/403/401/426」、准备回退到上一版，或核对当前仓库到底具备哪些部署前置条件。仅覆盖 Web 与 Relay；Companion、桌面、手机打包和 core 运维不在本 skill。
---

# /deploy — Web 与 Relay 上线、核验、回退

事实源是 `README.md`「浏览器跨网连接」、`apps/web`、`apps/relay`、`contexts/relay`、`packages/relay-tunnel`。本 skill 只补部署操作与判据，不重复跨网协议细节。

## 硬约束

- **默认不执行任何远端动作。** 只有大佬在本轮对话里明确说「部署 / 上线 / 回退」才动远端；否则只跑本地检查并报告缺口。
- 密钥由大佬持有。不生成、不读取、不回显、不写进对话、日志、提交或构建产物；secrets 文件放在仓库外，权限 `600`。
- 仓库里**没有**部署工作流、环境或发布密钥。CI 只有 `.github/workflows/ci.yml` 跑 `pnpm check`，通过不等于已上线。
- 外部服务一步都不可本地证明。未实测的步骤按 `docs/agents/acceptance.md` 写成「未验证 + 缺口 + 下一步」。

## 事实地图

| 面               | 事实                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web              | `@sigo/web`，Vite 静态构建，产物 `apps/web/dist`（`index.html` + `assets/*`，含 `ghostty-vt-*.wasm`）。`build` 脚本只有 `vite build`；唯一的构建期变量是可选的 `VITE_SIGO_OFFICIAL_SERVICE`（官方服务 origin，只影响登录页显示「官方」与「切回官方」）。服务地址来自页面 URL 参数 `?service=<origin>`，同一份产物可对接任意服务                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Web 入口         | `@sigo/web`，Vite 静态构建，产物 `apps/web/dist`（`index.html` + `assets/*`，含 `ghostty-vt-*.wasm`）。`build` 脚本只有 `vite build`；唯一的构建期变量是可选的 `VITE_SIGO_OFFICIAL_SERVICE`（官方服务 origin，只影响登录页显示「官方」与「切回官方」）。服务地址来自页面 URL 参数 `?service=<origin>`，同一份产物可对接任意服务                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 路由             | path 路由（ADR-0011）：`/` 我的电脑、`/login`、`/device?user_code=`，`?service=` 在应用内链接上保留；旧的 `?remote=<环境 id>`、`?view=` 仍挂在 `/` 下（迁移中）。静态托管必须把对应不到文件的路径回退到 `index.html`（SPA 深链重写）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Relay            | `@sigo/relay-worker`，名字 `sigo-relay`，入口 `apps/relay/src/index.ts`，wrangler 4.116.0，`compatibility_date` 2026-02-01，`send_metrics: false`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| DO               | 绑定 `ENVIRONMENT_RELAY` → `EnvironmentRelay`（每环境一个），迁移 `v1` 建 `AccountRelay`、`v2` 删它并建 `EnvironmentRelay`；只在 DO 存储里记上次在线时间                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| D1               | 绑定 `DB` → `database_name` `sigo`，**不提交 `database_id`**（wrangler 默认 auto-provision）；迁移目录 `apps/relay/migrations`（Drizzle 生成）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Relay 配置       | `wrangler.jsonc` 只有 `main`/`compatibility_date`/DO/迁移：**无 `routes`、无 `vars`、无静态资源**。域名与 `SIGO_WEB_ORIGIN` 都不在文件里                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 官方部署         | Cloudflare 账号 Berth，zone `sigo.sh`。Relay `sigo-relay` → 自定义域 `api.sigo.sh`；Web `sigo-web`（`apps/web/wrangler.jsonc`，纯静态资源 Worker）→ 自定义域 `sigo.sh`；D1 `sigo`。两者分属不同 Worker 与 origin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Relay 运行时输入 | 明文变量 `SIGO_WEB_ORIGIN`（Origin 闸 + CORS）、`SIGO_SERVICE_ORIGIN`（账号 JWT 与 BootstrapGrant 的 iss）；secrets `BETTER_AUTH_SECRET`、GitHub/Google OAuth 凭据、可选的 Sign in with Apple 五项（见下文「Apple 登录配置与密钥轮换」），可选的 `EXPO_ACCESS_TOKEN`（推送网关转给 Expo Push 时用；Expo 项目开启推送访问令牌时必填），以及锁屏实时活动的 APNs 三项 `APNS_KEY_ID`、`APNS_TEAM_ID`、`APNS_PRIVATE_KEY`（勾了 APNs 的 `.p8` 原文，只用 `wrangler secret put` 设，不进仓库和票面；缺任一项时网关照常记账但不发实时活动）。`APNS_BUNDLE_ID` 默认 `sh.sigo.app`；`APNS_ORIGIN` 只给本地验收，线上不设。实时活动的归零结束靠 `wrangler.jsonc` 里的定时触发（`*/5 * * * *`）。APNs 只收 HTTP/2，线上 Worker 能直连，本地 `wrangler dev` 不能，本地验收用 `node tooling/apns-forwarder/forward.mjs` 并把 `APNS_ORIGIN` 指过去。没有任何共享访问密钥：浏览器凭账号 JWT 开隧道、凭代签 grant 接入环境，Companion 用环境私钥应答中继挑战，环境须先经 `sigo login` 挂到账号 |
| 代码内置上限     | 每账号电脑配额 `SIGO_ENVIRONMENT_QUOTA`（默认 3）、每环境 64 条隧道（`MAX_TUNNELS`）；账号路由、grant 代签（每 IP 每分钟 20 次）、「我的电脑」（每 IP 每分钟 120 次）与推送网关（每 IP 每分钟 600 次）按 `cf-connecting-ip` 限流，没有 CF 限流/WAF 配置                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

缺 `BETTER_AUTH_SECRET` 或任一 origin 时 `readAccountServiceConfig` 返回空：账号路由、grant 代签和浏览器隧道一律不可用（隧道 401），不会降级成匿名访问。

## 前置核对（本地，先跑）

```sh
node --version                  # .nvmrc 要求 24；本机 26 已能构建与跑测试
pnpm install --frozen-lockfile
pnpm build                      # 必须整仓构建，不能只建单个包
git status --porcelain          # 空 = 发布的是已提交内容
pnpm exec playwright install chromium   # 首次跑浏览器验收
pnpm check                      # CI 同款门
```

**为什么必须整仓 `pnpm build`**：`apps/web` 和 `apps/relay` 通过 `exports` 指向 `contexts/relay`、`packages/*` 的 `dist`。只跑 `pnpm --filter @sigo/web build` 会报 `Rollup failed to resolve import "@sigo/terminals/contract"`；只跑 relay 的 wrangler 会报 `Could not resolve "@sigo/relay/contract"`。这不是配置坏了。

## Web 部署

1. 本地构建并核对产物：

   ```sh
   pnpm build
   test -f apps/web/dist/index.html
   ls apps/web/dist/assets/*.wasm
   grep -o '/assets/[^"]*' apps/web/dist/index.html | head
   ```

2. 静态站点的前置条件（缺一即不可用）：

   - **HTTPS origin**。设备密钥用 `crypto.subtle` + IndexedDB，终端 Wasm 也要求 secure context；`http://127.0.0.1` 只在本地 Companion 场景被豁免。
   - **origin 独立于 Worker**。Worker 不下发前端代码；Web 与 Worker 同源会让中继被攻破时能换掉持有设备密钥的脚本（ADR-0002）。
   - **发布权限由站点所有者控制**，不与 Relay 共用一套凭据。
   - 根路径托管 `apps/web/dist`，`/assets/*.js` 返回 JavaScript、`/assets/*.wasm` 原样返回二进制（`fetch` + `WebAssembly.compile`，不依赖 `application/wasm`）。对应不到文件的页面路径（`/login`、`/device?user_code=` 等）回退 `index.html`；发布后核对缺失的 `/assets/*.wasm` 不在产物里漏传。
   - 响应头 `Referrer-Policy: no-referrer`。登录交接的 `#handoff=` 片段和设备码 `user_code` 都带敏感值。
   - CSP 写在 `apps/web/public/_headers`（构建时拷进 `dist`）：`script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`。
     **不限制 `connect-src`**：官方 Web 允许用户填自建服务，连接目标在构建期未知。`'wasm-unsafe-eval'` 给终端 Wasm。

3. 官方站点发布（Workers Static Assets，`not_found_handling: single-page-application`：`/login`、`/device` 等 path 路由没有对应文件，回退 SPA 壳 `index.html`）：

   ```sh
   VITE_SIGO_OFFICIAL_SERVICE=https://api.sigo.sh pnpm --filter @sigo/web build
   cd apps/web && pnpm exec wrangler deploy --domain sigo.sh
   ```

   不带 `VITE_SIGO_OFFICIAL_SERVICE` 构建的产物没有「官方」服务，打开根路径会要求填服务地址。不要把密钥或 `.env*` 放进 `public/` 或产物目录。

4. 没有可用站点时不要临时找公共托管凑数：跨网工作台持有账号会话、设备密钥和终端画面。

## Relay 部署

前置：Cloudflare 账号 + 已 `wrangler login`（交互式，大佬在终端跑；agent 不读取其他 CLI 的 OAuth 令牌冒充登录）、Web 站点已确定 HTTPS origin、大佬授权生成 `BETTER_AUTH_SECRET` 并放在仓库外；GitHub/Google OAuth 可选，缺凭据时对应按钮不显示。

`cf deploy`（新版 Cloudflare CLI）目前不适用：它要求 wrangler ≥ 4.136 且只读实验性的 `cloudflare.config.ts`，不读 `wrangler.jsonc`，而自建一体包、dry-run 构建与 miniflare 测试都依赖 `wrangler.jsonc`。`cf` 可用于只读查询（`cf zones list`、`cf workers list`）。

1. 准备 `SIGO_WEB_ORIGIN`：就是 Web 站点的 origin，不带路径、查询或末尾斜杠（对照 `readRelayOrigin` 的校验）。**它同时决定 CORS 和 Origin 闸**，配错的表现是浏览器端 403，`curl` 不带 `Origin` 时也是 403。

2. 准备 secrets 文件（仓库外，`chmod 600`；官方部署放在 `~/.sigo-secrets/relay-secrets.json`）。用 JSON 格式，多行 PEM 可直接作为字符串值：

   ```json
   {
     "BETTER_AUTH_SECRET": "…",
     "GITHUB_CLIENT_ID": "…",
     "GITHUB_CLIENT_SECRET": "…",
     "GOOGLE_CLIENT_ID": "…",
     "GOOGLE_CLIENT_SECRET": "…",
     "APPLE_CLIENT_ID": "…",
     "APPLE_APP_BUNDLE_IDENTIFIER": "…",
     "APPLE_TEAM_ID": "…",
     "APPLE_KEY_ID": "…",
     "APPLE_PRIVATE_KEY": "<AuthKey_<KEYID>.p8 全文，换行写成 \\n>"
   }
   ```

   ```sh
   # 生成 BETTER_AUTH_SECRET（32 字节无填充 base64url）；输出即密钥，别贴进对话
   node -p "require('node:crypto').randomBytes(32).toString('base64url')"
   ```

   更换 `BETTER_AUTH_SECRET` 会让已有会话和 `signing_keys` 里的签名钥失效（需同时清空该表），已签出的 grant 与账号 JWT 也随之作废。
   它还加密着 `account_identities` 里的第三方 token：更换后 Apple 身份的 refresh token 解不开，这些账号删号时撤销会失败（503），必须先轮换完再上线 Apple，或接受这批账号要重新用 Apple 登录一次。

   **Apple 登录配置与密钥轮换**（可选；iOS 上架时必须，审核指南 4.8 / 5.1.1(v)）：

   - Apple 开发者后台（官方已于 2026-11-25 配好，团队 zhiyi chen `724DYNL74A`）：App ID `sh.sigo.app`（与 `apps/mobile/app.json` 的 `ios.bundleIdentifier` 一致）启用 Sign in with Apple；
     Services ID `sh.sigo.web`，主 App ID `sh.sigo.app`，Domains `api.sigo.sh`，Return URL `https://api.sigo.sh/api/auth/callback/apple`；
     Key `Sigo Sign in with Apple`（Key ID `8P855AMVML`），`.p8` 只能下载一次，放在仓库外的 `~/.sigo-secrets/`。
     自建服务用自己的团队，Domains 填中继域名，Return URL 填 `${SIGO_SERVICE_ORIGIN}/api/auth/callback/apple`（必须 HTTPS）。
   - 五项缺一项 Apple 就不出现在 `/.well-known/sigo`（Web 与 iOS 都不显示 Apple 按钮）：
     `APPLE_CLIENT_ID`（Services ID）、`APPLE_APP_BUNDLE_IDENTIFIER`、`APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_PRIVATE_KEY`（`.p8` 全文；写成单行时用字面量 `\n` 分隔也能解析）。

   - **client secret 不需要轮换**：服务不保存 Apple 的 client_secret，每次换 token / 撤销时用 `.p8` 现签一个 10 分钟有效的 ES256 JWT
     （`contexts/accounts/src/infrastructure/apple.ts` 的 `appleClientSecret`），所以没有「6 个月到期」这回事。
   - **要轮换的是 `.p8` 密钥**（定期或怀疑泄漏）：后台再建一把新钥（同一 Team 可同时有两把）→ 同一次部署里覆盖 `APPLE_KEY_ID` 与 `APPLE_PRIVATE_KEY`
     → 用 Web 走一次 Apple 登录、用测试账号删一次号确认撤销成功 → 回后台 Revoke 旧钥。新旧钥不要分两次部署，`KEY_ID` 与私钥不匹配时 Apple 一律回 `invalid_client`。
   - 撤销失败（Apple 不可用或配置错）时删号返回 503 `APPLE_REVOKE_FAILED`，账号原样保留，客户端提示稍后重试；
     有 Apple 身份的账号在 Apple 配置缺失时同样删不掉。用户已在 Apple ID 设置里停用 Sigo（`invalid_grant`）视为已撤销。

3. 从仓库根部署（先 `pnpm build`）：

   ```sh
   cd apps/relay && pnpm exec wrangler deploy \
     --var SIGO_WEB_ORIGIN:https://sigo.sh \
     --var SIGO_SERVICE_ORIGIN:https://api.sigo.sh \
     --domain api.sigo.sh \
     --secrets-file ~/.sigo-secrets/relay-secrets.json
   ```

   - `--domain` 每次都带：它是本次部署的触发器，省略会把自定义域解绑。

   - `--secrets-file` 是**追加**语义：文件里没有的旧 secret 不会被删。轮换密钥要显式覆盖同名 secret。
   - `--var` 只对本次部署生效。wrangler 部署时默认删掉配置里没有的明文变量，所以**每次部署都要带 `--var`**，或把它写进 `wrangler.jsonc` 的 `vars`；在 dashboard 手改明文变量会被下次部署静默覆盖。
   - 部署输出会打印 `Current Version ID` 与实际绑定，逐条核对 `ENVIRONMENT_RELAY`。**别把 secret 值贴进报告**。

4. D1 迁移（首次部署已于 2026-11-25 实测：自动建库 `sigo`，`0000`–`0002` 迁移成功）：
   - 首次部署：上一步的 `wrangler deploy` 按 `database_name` 自动创建 D1；随后立刻执行
     `pnpm --filter @sigo/relay-worker db:migrate:remote`。建表前账号、链接与 grant 代签会 500。
   - 之后：**先** `db:migrate:remote` **再** `wrangler deploy`，迁移只做加法（加表、加可空列），保证旧版本 Worker 仍能跑在新结构上。
   - 迁移只前进；Worker 回退不会撤销 D1 迁移。删列、改名要拆成「加新结构 → 部署 → 再删旧结构」两次发布。
5. DO 迁移：配置里 `v1` 建 `AccountRelay`，`v2` 删掉它并建 `EnvironmentRelay`（旧实例只有连接，无数据可迁）。之后**改类名或存储后端必须新增迁移 tag**；把本地迁移列表改回旧状态再部署会被 wrangler 以「远端有未知迁移」拒绝（Cloudflare 侧行为，未实测）。迁移只前进，不能用回退撤销。

6. 域名：`wrangler.jsonc` 不写 `routes`（自建一体包要保持无域名），官方部署用 `--domain` 绑定自定义域，Cloudflare 自动建 DNS 记录和证书。Web origin 与中继 origin 必须不同。本机 DNS 可能缓存了绑定前的 NXDOMAIN，核验时用 `dig @1.1.1.1` 取 IP 后 `curl --resolve`。

## 本地可验证检查（本 skill 的完成判据）

```sh
pnpm build
pnpm --filter @sigo/relay-worker exec wrangler deploy \
  --dry-run --outdir "$(mktemp -d)" \
  --var SIGO_WEB_ORIGIN:https://workbench.example.com \
  --var SIGO_SERVICE_ORIGIN:https://relay.example.com
pnpm exec playwright test --config tooling/tests/playwright.config.ts -g "账号用户经中继"
pnpm exec playwright test --config tooling/tests/playwright.config.ts bootstrap-grant.spec.ts
pnpm check
```

判据：

- `pnpm build` 通过，且 `apps/web/dist/index.html`、`apps/web/dist/assets/*.wasm` 存在。
- wrangler dry-run 打印 `env.ENVIRONMENT_RELAY (EnvironmentRelay)` 与 `env.SIGO_WEB_ORIGIN`，且不需要账号凭据。**dry-run 不校验 secret 是否存在，也不应用 DO 迁移**，别拿它当部署成功。
- Playwright observe.spec「账号用户经中继打开电脑…」1 passed：它用 miniflare 跑真实 `apps/relay/dist` + DO + D1 + `apps/web/dist` 静态资源和真实 Companion（`sigo login` 挂到账号夹具），覆盖「我的电脑 → 打开」、grant 代签接入、环境密钥挑战、隧道、中继重启重连、只见密文和撤销；`bootstrap-grant.spec.ts` 覆盖 grant 重放、错 aud、错 cnf、其他账号四个拒绝场景；`environment-relay.spec.ts` 覆盖 `sigo login` 后自动接入、「我的电脑」在线/延迟/离线和中继重启重连。默认 core 是协议夹具；设 `SIGO_TEST_HC="$(command -v hc)"` 才验证真实 core，报告中要区分。
- `pnpm check` 全绿。

响应断言也可脱离浏览器核对；下表是本地 miniflare 实测（`$WEB=https://<web>`、`$RELAY=https://<relay>`，密钥从文件读，不回显）：

| 请求                                                             | 期望                                        |
| ---------------------------------------------------------------- | ------------------------------------------- |
| `POST $RELAY/v1/account/environments/<uuid>/grant`（无 Bearer）  | 401 `session_required`                      |
| 同上 + 别的账号的 Bearer                                         | 404 `unknown_environment`（不透露环境归属） |
| `OPTIONS` 同上（`Origin: $WEB`）                                 | 204 + ACAO，允许 POST 与 Authorization      |
| `OPTIONS` 同上（`Origin: https://evil.example`）                 | 403                                         |
| `GET $RELAY/v1/environments`（旧发现路由）                       | 404                                         |
| `GET $RELAY/v1/environments/<uuid>/browser`（非 WebSocket 升级） | 426                                         |

以上由 `apps/relay/test/bootstrap-grant.test.ts`（Seam 1）断言。

## 部署后核验（外部，需大佬授权与真实资源）

Web：

```sh
W=https://workbench.example.com
curl -sS -m 20 -o /dev/null -w "root=%{http_code}\n" "$W/"
curl -sS -m 20 -D - -o /dev/null "$W/" | grep -i referrer-policy
asset=$(curl -sS -m 20 "$W/" | grep -o '/assets/[^"]*\.js' | head -1)
curl -sS -m 20 -o /dev/null -w "asset=%{http_code} type=%{content_type}\n" "$W$asset"
```

- `root=200`、`referrer-policy: no-referrer`、asset 为 JavaScript 且 200。
- 浏览器打开 `$W/?service=$R`：登录页列出已配置的登录方式；控制台无 CSP/CORS 报错；登录后「我的电脑」能列出电脑，点「打开 →」后终端画面能渲染（Wasm 加载成功）。

Relay：

```sh
R=https://<relay>
curl -sS -m 20 "$R/.well-known/sigo"                                   # 版本、登录方式、JWKS 地址
curl -sS -m 20 -o /dev/null -w "grant=%{http_code}\n" -X POST "$R/v1/account/environments/00000000-0000-4000-8000-000000000000/grant"   # 401
```

- 端到端：Companion 先 `sigo login` 挂到账号，再启动（自动连登录时的服务，或设 `SIGO_RELAY_ORIGIN=$R`）；浏览器登录同一账号，「我的电脑」显示在线，点「打开 →」直接看到终端（首次经 grant 接入，之后凭设备钥直接连接）；重启中继后 Companion 自动重连、浏览器 **Reconnect viewer** 恢复；本机撤销设备后该浏览器显示「无法打开这台电脑」。
- 中继查不到环境（`online: false`）先看 Companion 日志里的连接错误：升级 404 = 环境没挂到账号（先 `sigo login`），409 = 本机环境密钥与登记的不一致（状态目录被重建），1008 = 挑战签名不对；再看 Origin 闸（403）、账号 JWT（隧道 401）、Worker 是否换了 URL。
- 打开电脑失败：「账号里没有这台电脑」= grant 代签 404（不是所属账号或已解除）；「没有接受本次连接凭据」= 环境拒绝 grant（Companion 取不到 `$R/.well-known/sigo` 的 JWKS 时是 503，查 Companion 到服务的网络；时钟偏差超过 30 秒也会被拒）。

## 回退

Web（无版本机制，靠产物）：

1. 回到上一版提交，`pnpm install --frozen-lockfile && pnpm build`，重新上传 `apps/web/dist`。
2. 若托管平台有版本/回滚能力，优先用它；仓库不保存历史产物，删掉 `dist` 后必须能重建。
3. 页面按 origin 缓存设备密钥（IndexedDB）与账号会话（localStorage）；同一 origin 回退到旧代码不影响已受信设备（协议未变时）。

Relay：

```sh
pnpm --filter @sigo/relay-worker exec wrangler deployments list
pnpm --filter @sigo/relay-worker exec wrangler versions list
pnpm --filter @sigo/relay-worker exec wrangler rollback <version-id> -m "回退原因"
```

- 回退只换 Worker 版本，**不撤销 DO 存储、DO 迁移与 D1 迁移**；回退前确认旧版本能读当前存储布局（本仓库已有 `v2`（删 `AccountRelay`），回退到 SIGO-38 之前的版本会因找不到 `AccountRelay` 失败，只能前滚）。
- 回退后再跑一次上面的 curl 矩阵和 `wrangler versions view <version-id>`，核对 `SIGO_WEB_ORIGIN` 是否随版本变化；secret 不随版本回退。
- 删除 Worker 不会自动清空 DO 存储；彻底下线前按 Cloudflare 侧实际保留策略处理（未验证）。
- 回退到 SIGO-40 之前的版本会恢复已删除的发现路由，但它依赖已删除的共享发现密钥，跨网浏览器无法使用；只能前滚。

## 自建一体包（Deploy to Cloudflare）

给自建者的同一个 Worker，事实源 [docs/self-host.md](../../../docs/self-host.md)。按钮要求仓库自包含，所以 `apps/relay/scripts/pack-self-host.ts` 产出一体包，`.github/workflows/self-host.yml` 推到 `self-host` 分支，按钮指向该分支。本地核验：

```sh
pnpm turbo run build --filter @sigo/relay-worker
OUT=$(mktemp -d)/self-host
pnpm --filter @sigo/relay-worker pack:self-host "$OUT"
(cd "$OUT" && "$OLDPWD/apps/relay/node_modules/.bin/wrangler" deploy --dry-run --outdir "$(mktemp -d)")
pnpm exec vitest run --project relay apps/relay/test/self-host-pack.test.ts
```

判据：dry-run 打印 `env.ENVIRONMENT_RELAY (EnvironmentRelay)`、`env.DB (sigo)` 与两个空字符串 var，`Total Upload` 只有一个模块（迁移 SQL 不进 Worker）。在包目录写临时 `.dev.vars`（`chmod 600`，用完删除）后 `wrangler d1 migrations apply DB --local && wrangler dev --var SIGO_SERVICE_ORIGIN:http://127.0.0.1:<端口> --var SIGO_WEB_ORIGIN:<Web>`，`/.well-known/sigo` 应返回配置的登录方式且 `web` 等于 Web origin；不带 `--var` 时应 404。按钮部署、分支发布工作流和真实 OAuth 都需要真实账号，未授权时标未验证。

## 外部前置现状

已具备（2026-11-25 首次上线）：Cloudflare 账号 Berth 与 zone `sigo.sh`；`sigo-relay` → `api.sigo.sh`、`sigo-web` → `sigo.sh` 两个独立 origin；D1 `sigo`；`BETTER_AUTH_SECRET` 与 Apple 五项（仓库外 `~/.sigo-secrets/`）。

仍缺：

1. GitHub/Google OAuth 应用与凭据：未注册，线上只有 Apple 登录。
2. 部署自动化：无 deploy workflow、无环境、无 CI secret、无版本元数据/健康端点；只能手动部署与人工核验。
3. 观测与防护：`send_metrics: false`，无 Logpush/Sentry/告警，无限流；并发上限只在代码里。
4. 非生产环境：没有 staging 分层，同一条命令直接改线上 Worker。
5. 真机/真实浏览器跨网验收：需真实 Companion + core 接入线上中继，本 skill 只做了本地 miniflare 与协议夹具验证。

## 完成判据

- 本地四项检查全绿，且报告写清哪些是夹具验证。
- 若已授权部署：贴出 `Current Version ID`、Web/Relay 的 HTTPS origin、curl 矩阵结果与浏览器端到端结论；任一项缺失即未完成。
- 未验证项逐条列出，不把「curl 401/403 符合预期」写成「跨网已可用」。
