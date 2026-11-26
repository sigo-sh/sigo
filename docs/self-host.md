# 自建服务

自建服务就是把官方用的那个 Worker（账号服务 + 中继，D1 + Durable Object）部署到自己的 Cloudflare 账号（ADR-0002 第 7 条）。客户端在登录页「官方 / 自定义服务」之间切换，按 `/.well-known/sigo` 判断地址能不能用。账号和电脑只属于一个服务。

## 一体包与部署按钮

Cloudflare 的「Deploy to Cloudflare」按钮要求按钮指向的仓库或子目录自包含（monorepo 子目录不能依赖 workspace 包），`apps/relay` 不满足。所以单独产出一个一体包：

- `apps/relay/scripts/pack-self-host.ts` 把已构建的 `apps/relay/dist/index.js`、由 `apps/relay/wrangler.jsonc` 派生的配置（同一份 binding、DO 迁移、D1 迁移目录，`no_bundle`）、`migrations/*.sql`、`.dev.vars.example`（密钥清单）、带 `cloudflare.bindings` 说明和 `deploy` 脚本的 `package.json`，以及部署说明 `apps/relay/self-host/README.md` 打进一个目录。
- `.github/workflows/self-host.yml` 在 `main` 每次推送后把这个目录强推到 `self-host` 分支。按钮地址：`https://deploy.workers.cloudflare.com/?url=https://github.com/sigo-sh/sigo/tree/self-host`。
- 包里的 `deploy` 脚本是 `wrangler d1 migrations apply DB --remote && wrangler deploy`：先迁移再部署，迁移用 binding 名，用户在按钮里改了库名也能用（Cloudflare 文档的要求）。
- `vars` 里 `SIGO_WEB_ORIGIN`、`SIGO_SERVICE_ORIGIN` 留空：按钮逐项提示；没填或填错时服务对账号路由一律 404（fail closed），不会以错误配置上线。
- `apps/relay/test/self-host-pack.test.ts` 守着包和官方 Worker 的配置不漂移。

注册 GitHub OAuth App、Google OAuth 客户端的步骤和命令行部署方式在 [apps/relay/self-host/README.md](../apps/relay/self-host/README.md)（随包分发）。

用哪个 Web：服务只认一个 `SIGO_WEB_ORIGIN`（CORS、设备码确认页都用它）。自建者可以填官方 Web 的 origin，直接用官方 Web；也可以自己托管 `apps/web/dist`（见 deploy skill）。

电脑挂到自建服务：装好 `sigo` 命令（README「安装」）后运行 `SIGO_SERVICE_ORIGIN=https://<自建服务> sigo login`，确认后 `sigo start`，Companion 自动连到登录时的服务。服务器上要常驻时，按 README「常驻运行」用 systemd user unit 或 launchd 托管 `sigo start`。

## 锁屏通知与实时活动经官方网关

只有官方持有 `sh.sigo.app` 的 APNs key，自建服务发不了实时活动；官方 Expo 项目开了增强推送安全时也发不了锁屏通知。所以自建服务的推送统一经官方网关（ADR-0007、SIGO-83）：

- 官方 App 登录自建服务时，在官方服务上登记一个推送安装（安装号 + 只在手机里的安装密钥），为每台电脑领一份推送凭据，随推送登记经端到端加密交给电脑。
- 电脑（Companion）拿凭据把密封投递、回执查询和实时活动上报交给官方网关 `/v1/push/credential/*`。官方网关不认来源服务器，只认凭据，每份凭据每分钟 120 次；官方网关只看得到 token、计数和密文。
- 电脑撤销设备时到官方网关作废这份凭据；App 退出自建服务的账号（或删号）时删除整个推送安装，所有电脑手里的凭据随之失效。
- 构建里没有官方服务（`EXPO_PUBLIC_SIGO_SERVICE_ORIGIN` 为空）的 App 不领凭据；Companion 没有凭据时照旧走自建服务自己的网关或直连 Expo。

## 登录页切换服务

- **Web**（WebPair 画板底部）：显示「服务器 · 官方」或「服务器 · <host>」。官方服务地址由构建期变量 `VITE_SIGO_OFFICIAL_SERVICE` 注入；不设时（例如自建 Web、测试构建）没有「官方」，按钮叫「更换服务器」，在自定义服务上另有「切回官方」。当前服务只放在地址栏 `?service=`，切换就是跳到 `/?service=<新服务>`，每台服务的 Bearer 会话本来就按服务 origin 分开存。
- **手机**（IOSStateEmpty 画板底部）：官方服务是构建期 `EXPO_PUBLIC_SIGO_SERVICE_ORIGIN`；用户选的自定义服务存在 SecureStore `sigo.service`，切回官方时删除。expoClient 的会话 cookie 按服务分开存（`sessionStoragePrefix`），切走再切回仍保持登录；切换时清掉中继连接缓存。没有官方服务也没选过服务时，首页是「连接 Sigo 服务」表单。
- 地址可省略 `https://` 和末尾斜杠（`readServiceAddress`），其余规则同 `readRelayOrigin`：只收 https，本机开发可用 `http://127.0.0.1`。

### 填错地址的提示

切换前先读 `/.well-known/sigo`，用 `checkServiceMetadata`（`@sigo/accounts/contract`）判定；不通过就留在原服务。直接打开配错的服务时，登录页同样显示原因。

| 情况                                                                     | 提示                                                                       |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| 格式不对（http 远程地址、带路径等）                                      | 服务地址要用 https:// 开头，不带路径。                                     |
| 网络失败、超时、CORS、重定向                                             | 连不上这个地址，请检查地址和网络。                                         |
| 404、网页、其他 JSON                                                     | 这个地址不是 Sigo 服务。                                                   |
| 元数据版本比客户端新                                                     | 这台服务器的版本比本网页（App）新……                                        |
| `jwks` 的 origin 与填写的不同（`SIGO_SERVICE_ORIGIN` 配错）              | 这台服务器声明的地址是 X，与填写的不一致。请检查它的 SIGO_SERVICE_ORIGIN。 |
| 元数据 `web` 不是当前网页（`SIGO_WEB_ORIGIN` 指向别的 Web，仅 Web 检查） | 这台服务器只允许从 X 登录。并给出「去 X 登录」链接                         |
| 没有任何登录方式（缺 OAuth 凭据）                                        | 这台服务器还没有配置登录方式。                                             |

为此元数据新增 `web` 字段（服务的 `SIGO_WEB_ORIGIN`）。它本来就公开在 CORS 头和设备码链接里，不是新暴露的信息。`jwks` 同源检查与 Companion 验 grant 的规则一致（`service-keys.ts` 只信同源 JWKS），在登录页就能提前发现 `SIGO_SERVICE_ORIGIN` 配错。

## 官方 App 的原生 idToken 能否用于自建服务

结论：**技术上能验签，但不应该开放**。官方 App 只应对官方服务用原生 Sign in with Apple / Google 一键登录；切到自建服务时 App 走系统浏览器 OAuth，用自建者自己的 OAuth 凭据。App 的原生 Apple 登录（SIGO-45）已按此只在官方服务上显示（`account-screens.tsx` 用 `isOfficial(service)` 判断）。以下依据来自源码和公开文档，**没有用真实 Apple/Google 凭据实机验证**。

依据：

1. better-auth 1.7.27 的 idToken 登录（`POST /api/auth/sign-in/social` 带 `idToken`）只做离线验签：`@better-auth/core` 的 `social-providers/google.mjs` 用 Google JWKS 验签，`issuer` 为 `accounts.google.com`，`audience` 取 `options.clientId`（可以是数组）；`social-providers/apple.mjs` 用 Apple JWKS 验签，`issuer` 为 `https://appleid.apple.com`，`audience` 依次取 `options.audience`、`appBundleIdentifier`、`clientId`。验签不需要任何密钥。
2. 官方 App 拿到的 idToken，`aud` 是官方 bundle id（Apple 原生登录，Apple 文档：原生登录的 `aud` 是 App 的 bundle id）或官方 Google iOS/Android client id。这些都是公开标识。自建服务只要把它们配进 `audience`/`clientId`，就能验过官方 App 的 idToken。所以「能不能校验」的答案是能。
3. 但这样做会让 idToken 变成可跨服务重放的凭据：better-auth 的 `nonce` 由客户端随请求提交（`sign-in.mjs` 的 `idToken.nonce` 可选，服务端只比较 token 里的 nonce 与请求里的是否一致），服务端没有预先签发并绑定 nonce。用户把官方 App 切到一个恶意的「自建服务」并用原生登录时，这个服务拿到的 idToken 在 `maxTokenAge`（Apple 1 小时）内可以原样提交给官方服务，以该用户身份登录官方账号；反过来官方服务也一样。两个服务接受同一个 `aud`，就等于共享一个登录信任域，这和「账号只属于一个服务」相冲突。
4. SIGO-45 的原生 Apple 登录（`POST /api/auth/apple/native-sign-in`）在验 idToken 前还要用授权码向 Apple 换 refresh token（`contexts/accounts/src/infrastructure/apple.ts` 的 `signInNatively`）。换码要用 `client_id` = 官方 bundle id、由官方团队私钥签的 client secret，自建者拿不到，所以**自建服务事实上无法完成官方 App 的原生 Apple 登录**。反过来，恶意服务收到 identityToken、授权码和原始 nonce 后自己不换码，原样转交官方服务，仍能在授权码有效期（Apple 文档：5 分钟、一次性）内登录用户的官方账号，第 3 条的风险不因换码而消失。
5. 浏览器 OAuth 没有这个问题：授权码只发给 OAuth 客户端注册的回调地址，服务之间拿不到对方的 code。

做法：

- App 在非官方服务上不显示原生登录按钮（已实现：原生 Apple 按 `isOfficial(service)` 判断），GitHub/Google 走系统浏览器（SIGO-43 已有的 `signIn.social` + `sigo://` 深链流程），凭据是自建者自己注册的 OAuth App。
- Apple：自建服务要提供「通过 Apple 登录」，需要自建者自己的 Apple Developer 账号建 Services ID 并走网页流程；没有时就不提供，App Store 审核指南 4.8 只约束官方 App 内置的登录方式（官方服务一直提供 Apple）。
- 如果以后要让自建服务也支持原生一键登录，前提是服务端签发并消费一次性 nonce（与本服务会话绑定），且只接受由本服务签发的 nonce；在此之前不开放。

## Docker 版评估

结论：**暂不做**，维持 ADR-0002「Docker 版放到后续」。

- 现在的服务是 Workers 专有形状：中继是按环境一个的 Durable Object（WebSocket hibernation、`state.storage`），账号库是 D1（`drizzle-orm/d1`）。在 Node/容器里跑需要一层 DO 替身（每环境一个 actor + 持久化 + WebSocket 接管）和一个 D1 替身（SQLite 驱动换成 better-sqlite3/libsql），再加 TLS、反向代理、进程守护、备份。
- 现成路线有两条：一是在容器里跑 `workerd`（Cloudflare 开源运行时，支持 DO 与本地 SQLite 持久化，Miniflare 就基于它），二是重写 Node 适配层。前者改动小，但 `workerd` 官方说明它不是加固过的多租户沙箱、也不提供 Cloudflare 的边缘网络与 DDoS 防护，自建者要自己负责 TLS 与暴露面；后者是长期维护两套运行时。
- 需求面：Cloudflare 免费额度足够个人与小团队（Workers 免费层每日请求额度、D1 与 SQLite DO 的免费层），按钮部署无需服务器；需要 Docker 的主要是内网/离线环境。当前没有这类用户诉求。
- 触发重评的条件：有内网部署需求；或 Cloudflare 免费层不再覆盖 SQLite DO；或需要把服务放到 Cloudflare 以外的合规区域。届时优先评估 `workerd` 容器方案，测试复用 `apps/relay/test` 的 Miniflare 夹具（同一个 `workerd`）。

## 验证状态

- 本地实测：Playwright `tooling/tests/self-host.spec.ts`（本地 Worker 当自建服务：Web 切换 → GitHub 替身登录 → `sigo login` 挂电脑 → 隔离 HOME 里不设 `HC_SOCKET` 运行 `sigo start`，本机扫描找到 core → 「我的电脑」→ 打开终端读到协议夹具画面；填错地址的 6 类提示；直接打开配错的服务后换服务器）。`apps/relay/test/service-switch.test.ts`（元数据判定，取自真实 Worker）、`self-host-pack.test.ts`（一体包）。一体包在本地 `wrangler deploy --dry-run` 通过、`wrangler dev` 起服务并完成本地 D1 迁移后 `/.well-known/sigo` 返回正确元数据，变量留空时 404。
- 手机：iOS 模拟器上切换入口与「官方服务连不上」提示已渲染；在 App 里切到自建服务并登录、打开终端未在模拟器上点完（缺模拟器操作授权），登录到打开终端这段沿用 SIGO-43 已实测的同一流程。
- 未验证：真实 Cloudflare 账号上的按钮部署、`self-host` 分支发布工作流、真实 GitHub/Google OAuth、真机；idToken 结论未实机验证。
