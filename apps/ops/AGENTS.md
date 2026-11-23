# apps/ops — 运营台工作规则

## 定位

`apps/ops` = Sigla 运营台（Ops Console，[ADR-0283](../../docs/adr/0283-ops-console-cloudflare-access-operator-directory-and-operator-persona.md)）：第一个**不面向用户**的可部署壳。纯静态 SPA，与 `apps/web` 同栈（Vite + React 19 + Tailwind v4 + `@sigla/uikit`），不做 SSR、不做 mobile 版。

| 面 | 现状 |
|---|---|
| 运营人员管理（仅权限管理员） | ✅ SIGLA-2310 |
| 审计 / 个人数据访问日志查询（所有运营角色） | ✅ SIGLA-2310 |
| 举报队列 / 证据详情 / 申诉队列 | ✅ SIGLA-2311（`/api/ops/v1/reports*` / `appeals*`） |
| 群与用户查询、标识、取缔、社交撤权 | ✅ SIGLA-2313，照稿还原 SIGLA-2345（`/users/<userId>` · `/groups/<groupId>` · 虚群 `/groups/key/<群键>`） |
| 自动群配置、模板、平台词表与白名单 | SIGLA-2314 |
| 登录 / TOTP 注册 / 会话失效门 | ✅ SIG-262（`/login` · `/enroll`，`src/shell/AuthGate.tsx`） |

## 边界

- **只调同源 `/api/ops/v1/*`**（`apps/server` 的运营路由，经 Worker route 挂在运营台主机名上）。不直连 HL、不签名、不持有任何密钥或 token；不注入 API origin。
- **鉴权是自家会话**：Worker 每请求按 `__Host-sigla_ops` cookie 查 `ops_sessions` 并现查运营人员目录（ADR-0369 §3 / §4），页面本身不持有任何凭据、不注入 API origin。页面按 `/me` 的角色决定显示哪些页签，**只是体验**，权限以服务端用例判定为准——别在壳里实现角色规则。会话门在 `src/shell/AuthGate.tsx`：未登录 → `/login`（邮箱 OTP + TOTP 登录页），已登录但未注册 TOTP → `/enroll`，服务端对单因子会话的业务 API 一律 403 `TOTP_ENROLLMENT_REQUIRED`。
- **不进消费者包体**：`apps/web` / `apps/mobile` 不得 import 本壳任何代码，本壳也不 import 业务 context（运营用例在 `contexts/*` 的 `/server` 门，由 `apps/server` 承接）。
- 文案只有英文，不走 Lingui（内部工具，ADR-0283 未要求多语言）。

## 目录

```
apps/ops/
├── public/_headers               # CSP 与安全头（Workers Static Assets 读）
├── release-env/<network>.json    # 构建期公开变量（Turnstile site key），scripts/build-ci.mjs 读
├── scripts/build-ci.mjs          # 构建入口：注入 sitekey + 写 dist/version.json（发布探针）
├── src/
│   ├── main.tsx / OpsShell.tsx   # 入口 + 按 /me 装配左侧栏与 URL 路由（SIGLA-2344，每页 / 详情可直链）
│   ├── shell/                    # 侧栏 · 右上角身份 · 无权限页 · 页框 · 两行空态（照 web-ops-sidebar / identity / unavailable 稿）
│   ├── platform/                 # opsApi（ky，唯一 API 出口）、opsRouter（History 路由）、opsNav（入口与最低角色）、时间
│   └── pages/<面>/               # reports · operators · logs · people · auto-groups（按面分，兄弟面不互引）
├── vite.config.ts
└── wrangler.jsonc                # 静态资源 Worker：sigla-ops-testnet / sigla-ops-mainnet + custom domain
```

## 本地运行

```bash
pnpm -F server dev     # :8787，自动跑本地 D1 迁移
pnpm -F ops dev        # :7300
```

本地登录走与线上同一条自建会话路径（ADR-0369）：`pnpm -F server dev` 的终端会打印 OTP 验证码（本地 `SIGLA_ENV=local` 用终端打印代替发信），第二因子 TOTP 首次在运营台「注册 TOTP」页扫码。没有绕过开关。目录里须先种这个邮箱，命令见 [`docs/runbooks/social-moderation.md`](../../docs/runbooks/social-moderation.md)「本地开发」。未种 → 登录不发信。

登录页的 Turnstile site key 是**构建期**变量 `VITE_TURNSTILE_SITE_KEY`：本地 dev 缺省用官方恒通过测试 key（配 `wrangler.local.jsonc` 的测试 secret），不配也能登录；线上构建从 `apps/ops/release-env/<network>.json` 注入，缺失时 `scripts/build-ci.mjs` 直接抛、页面也 fail closed（提交按钮禁用）。

`otp/start` 有单 IP 每 10 分钟 5 次的应用层限流（D1 `ops_auth_throttle`，ADR-0369 §8）。本地连发超过 5 次同样会 429；清 `USER_DB` 的 `ops_auth_throttle` 或等窗口过去即可。

## 登录面

| 路径 | 内容 |
|---|---|
| `/login` | 邮箱 → Turnstile → OTP → TOTP 两段式；首次登录（目录里还没有 TOTP 凭据）用「Continue without a code」换单因子会话 |
| `/enroll` | 单因子会话强制注册 TOTP，一次拿到 8 个恢复码 |
| 其余页面 | 由 `AuthGate` 按 `/me` 的 `totpEnrolled` 与会话态决定；业务 API 对单因子会话一律 403 `TOTP_ENROLLMENT_REQUIRED` |

登录成功后服务端下发 `__Host-sigla_ops`（HttpOnly / Secure / SameSite=Strict，12 小时绝对过期）；壳不持有任何 token，也不自己判角色——角色只决定显示哪些入口，权限以服务端用例为准。

## 部署

- 构建：`pnpm -F ops build` = `scripts/build-ci.mjs`，按 `SIGLA_RELEASE_NETWORK`（缺省 testnet）读 `release-env/<network>.json` 注入 `VITE_TURNSTILE_SITE_KEY`，跑 vite 后写 `dist/version.json`（发布确认探针）。
- 发布：进 `release.yml`（ADR-0318）——目标自动发现，`release.targets.json` 里 ops 的探针是 `https://ops.<env>/version.json`；testnet 随 develop 发布，mainnet 只从 main 手动 dispatch。两网 Worker 名 `sigla-ops-testnet` / `sigla-ops-mainnet`。
- 域名与 route：`wrangler.jsonc` 用 `custom_domain` 绑 `ops.testnet.sigla.pro` / `ops.sigla.pro`（橙云，`_headers` 与 Turnstile 都走 CF 边缘）；`apps/server` 用更具体的 route `ops.<env>/api/ops/v1/*` 承接运营 API（Cloudflare 规则：同主机名上 route 优先于 custom domain）。主 API 主机（`api.*`）上 `/api/ops/v1/*` 一律 404。
- 前置（人工，见 [`docs/runbooks/social-moderation.md`](../../docs/runbooks/social-moderation.md)）：`apps/server` 的 vars `OPS_HOSTNAME` / `OPS_MAIL_FROM` 与 secrets `OPS_CREDENTIAL_KEY` / `RESEND_API_KEY` / `TURNSTILE_SECRET`、USER_DB 迁移到 `0003_ops_auth_throttle`、首个 `access_admin` 种子。缺任一 secret = 对应端点 503（fail closed）。
- 手动应急：`pnpm -F ops cf:deploy`（testnet）/ `pnpm -F ops exec wrangler deploy -e mainnet`；日常发布走管线，不用手拍。

## 收尾校验

```bash
pnpm -F ops check-types
pnpm -F ops lint
pnpm -F ops build
pnpm react-doctor --scope changed   # 推前早知道，可选；CI react-doctor job 兜底（ADR-0308）
```

改了用户可见行为，用 `verify` skill（ego-browser）打开 `http://localhost:7300` 实测。
