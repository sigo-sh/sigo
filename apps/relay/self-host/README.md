# Herdbeat 自建服务

这是 Herdbeat 账号服务与中继的一体包：一个 Cloudflare Worker，带一个 D1 库（账号、电脑链接）和按电脑一个的 Durable Object（中继连接）。终端内容端到端加密，服务只转发密文。

本目录由 Herdbeat 仓库的 `apps/relay/scripts/pack-self-host.ts` 生成，不要手改；改动请提到上游仓库。

## 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/forsigner/herdbeat/tree/self-host)

部署页会：

1. 把本目录复制到你的 GitHub 账号下，并在你的 Cloudflare 账号里创建 Worker、D1 库和 Durable Object。
2. 逐项提示下面的变量和密钥（说明来自 `package.json` 的 `cloudflare.bindings`）。
3. 以 `npm run deploy` 部署：先应用 D1 迁移，再发布 Worker。

部署前先准备好：

| 名称                                        | 说明                                                                                                                    |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `HERDBEAT_SERVICE_ORIGIN`                   | 这个 Worker 的地址，例如 `https://herdbeat-relay.<你的子域>.workers.dev`；子域在 Cloudflare 控制台 Workers 页面右侧可见 |
| `HERDBEAT_WEB_ORIGIN`                       | 允许登录的 Herdbeat Web 地址，只能填一个。用官方 Web 就填官方 Web 的 origin；自己托管 Web 就填你的站点                  |
| `BETTER_AUTH_SECRET`                        | 至少 32 字节的随机串，例如 `openssl rand -base64 32`。更换后所有会话失效                                                |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub OAuth App，见下文                                                                                                |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth 客户端，见下文；不用 Google 登录可留空                                                                     |

GitHub 和 Google 至少配一个。两个地址都不带路径和末尾斜杠。地址留空或不合法时服务拒绝一切账号请求，不会以错误配置上线。

### 注册 GitHub OAuth App

1. 打开 GitHub → Settings → Developer settings → OAuth Apps → New OAuth App。
2. Homepage URL 填 `HERDBEAT_WEB_ORIGIN`；Authorization callback URL 填 `<HERDBEAT_SERVICE_ORIGIN>/api/auth/callback/github`。
3. 创建后复制 Client ID，再 Generate a new client secret，分别填进 `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`。

### 注册 Google OAuth 客户端

1. 打开 Google Cloud Console → APIs & Services → OAuth consent screen，按提示配置应用名称和支持邮箱，范围只需 `openid`、`email`、`profile`。
2. Credentials → Create credentials → OAuth client ID，类型选 Web application。
3. Authorized redirect URIs 填 `<HERDBEAT_SERVICE_ORIGIN>/api/auth/callback/google`；不需要填 JavaScript origins。
4. 把 Client ID 和 Client secret 填进 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`。同意屏幕处于 Testing 状态时，只有加进测试用户的账号能登录。

### 可选：网页 Sign in with Apple

需要你自己的 Apple Developer 账号：建一个 Services ID，Domains 填 Worker 域名，Return URL 填 `<HERDBEAT_SERVICE_ORIGIN>/api/auth/callback/apple`；再建一把启用 Sign in with Apple 的密钥并下载 `.p8`。把 `APPLE_CLIENT_ID`（Services ID）、`APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_PRIVATE_KEY`（`.p8` 全文）以及 `APPLE_APP_BUNDLE_IDENTIFIER`（你自己的 iOS App bundle id；没有自己的 App 时填与 Services ID 相同的值，未实测；不要填官方 App 的 bundle id）填上，五项缺一项就不提供 Apple 登录。官方 App 里的原生 Apple 登录只对官方服务开放，在自建服务上 App 用 GitHub/Google。

## 用命令行部署

```sh
npm install
npx wrangler login
npx wrangler deploy                       # 首次：按 database_name 自动创建 D1，并打印 Worker 地址
# 把 HERDBEAT_SERVICE_ORIGIN、HERDBEAT_WEB_ORIGIN 写进 wrangler.jsonc 的 vars
cp .dev.vars.example /安全位置/herdbeat.env  # 填好密钥，不要提交
npx wrangler secret bulk /安全位置/herdbeat.env
npm run deploy                            # 应用 D1 迁移并重新发布
```

之后升级：拉取新版本的本目录，执行 `npm run deploy`。迁移只前进；回退用 `npx wrangler rollback`，它不撤销 D1 迁移。

## 上线核验

```sh
R=https://herdbeat-relay.<你的子域>.workers.dev
curl -sS "$R/.well-known/herdbeat"
```

期望返回 `"service":"herdbeat"`、你配置的登录方式、`jwks` 以 `$R` 开头、`web` 等于 `HERDBEAT_WEB_ORIGIN`。`providers` 为空说明 OAuth 凭据没配上；整条返回 404 说明 `BETTER_AUTH_SECRET` 或两个地址有误。

然后：

1. 在 Web 或手机登录页点「使用自建服务器」（或「更换服务器」），填 `$R`。填错时页面会说明原因：地址格式、连不上、不是 Herdbeat 服务、服务声明的地址与填写的不一致（查 `HERDBEAT_SERVICE_ORIGIN`）、只允许另一个 Web 登录（查 `HERDBEAT_WEB_ORIGIN`）、没有登录方式。
2. 用 GitHub 或 Google 登录。
3. 电脑上运行 `HERDBEAT_SERVICE_ORIGIN=$R herdbeat login`，在浏览器确认后，「我的电脑」里出现这台电脑，点开即可打开终端。

账号和电脑只属于一个服务：切换服务需要重新登录，电脑也要对新服务重新 `herdbeat login`。

## 不支持

- 官方 App 里的原生 Sign in with Apple / Google 一键登录只对官方服务开放；自建服务在 App 里走系统浏览器登录。原因见上游仓库 `docs/self-host.md`。
- Docker / 非 Cloudflare 部署暂不提供。
