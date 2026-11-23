---
status: accepted
date: 2026-10-30
supersedes: []
amends:
  - 0083-apps-server-standalone-hono-cross-origin-api
superseded_by: []
amended_by: []
codified_in: []
---

# 0222. 第一方 Worker 共用一份 CORS 策略，按部署环境判定；staging 放行 localhost 任意端口

Date: 2026-10-30

## Status

Accepted（[SIGLA-1842](https://linear.app/forsigner/issue/SIGLA-1842)。大佬定原则「不背历史包袱，保证安全前提下尽量提供最好的开发体验」，agent 出方案、大佬拍板）。

取代 [ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md) D3 的 allowlist 口径（env vars 字符串、localhost 只进本地那份）。D3 的其余部分（同源守卫退役、OPTIONS 预检必做）不变。

## Context

- 2026-10-30 本地 `localhost:7001` 打 `bot.testnet.sigla.pro/me` 报 CORS，Bot 页进不去。
- 两个 Worker 两套口径：
  - `apps/server`：allowlist 是 `vars.CORS_ALLOWED_ORIGINS` / `CORS_DESKTOP_ORIGINS` 的逗号串，每个 env 各一份；testnet 不含 localhost，本地那份写死 7001 / 5174 两个端口。
  - `apps/bot`：代码常量，localhost 只在 Worker 自己跑在 localhost（wrangler dev）时放行；两张网的 web 域名互相放行。
- 结果：staging 不能当本地 web 的后端，纯前端开发也得起两个 Worker；换 web 端口还要同步改 server 的 allowlist。
- 两个 Worker 的鉴权都是 `Authorization: Bearer`，不用 cookie，不开 `Access-Control-Allow-Credentials`。

## Decision

### 1. 一份策略，两个 Worker 共用

新包 `@sigla/cors-policy`（`packages/`：跨 app 复用、无领域不变量）导出纯函数 `isAllowedOrigin(env, origin)`，`apps/server` 的凭据面 CORS 门和 `apps/bot` 的 CORS 门都只调它。白名单是代码常量，不再经 env 字符串注入。

server 公开读面（`PUBLIC_READ_PATH_PREFIXES`）的 ACAO `*` 不变（ADR-0084 D5），不经本策略。

### 2. 按部署环境判定，环境由 `vars.SIGLA_ENV` 声明

| `SIGLA_ENV` | 部署 | 放行 |
|---|---|---|
| `production` | `main` 晋升（`*.sigla.pro`） | `https://sigla.pro`、`app://sigla` |
| `staging` | `develop` 晋升（`*.testnet.sigla.pro`） | `https://testnet.sigla.pro`、`app://sigla`、`http://localhost:*`、`http://127.0.0.1:*` |
| `local` | 本机 `wrangler dev` | `app://sigla`、`http://localhost:*`、`http://127.0.0.1:*` |

- 部署环境与 HL 网络是两根轴，CORS 只看部署环境，不复用 `HL_NETWORK` / `NOTIFICATIONS_NETWORK`。
- 未配或非法值 = 谁都拿不到 ACAO（fail-closed，延续 ADR-0083 D6 的早失败）。两个 Worker 的配置测试钉死各 env 的取值。
- loopback 用整串锚定正则匹配（`^http://(localhost|127.0.0.1)(:port)?$`），拒绝子域伪装、路径、userinfo、https。
- 端口不设清单：dev-slot 多槽位、desktop dev、预览端口都直接可用，换 web 端口不再需要同步任何 allowlist。
- 每个 Worker 只认自己环境的 web 站点：bot 不再跨网互相放行（跨网 token 本来也过不了 service binding 校验）。
- 桌面壳 `app://sigla` 三个环境都放行。mainnet 桌面 App 尚未发布（ADR-0210 §8），提前放行不改变攻击面：非浏览器调用方本来就能伪造任意 `Origin`。

## 安全依据

- CORS 只约束浏览器，挡不住 curl；两个 Worker 的真防线一直是会话门（Bearer）。
- 没有 cookie，浏览器不会自动带凭据：localhost 页要调用受保护接口，必须先在自己的 origin 上拿到 token（用户签 SIWE 或扫码配对）。浏览器存储按 origin 隔离，localhost 读不到 `testnet.sigla.pro` 的 token。
- 放行 localhost 只发生在 staging，涉及的只有 testnet 资金；`production` 永不放行 loopback，由单测和两个 Worker 的配置测试守住。

## Consequences

- 本地 web 可以直接把 staging（`api.testnet` / `bot.testnet`）当后端，不起任何 Worker；本地后端开关见 SIGLA-1843。
- server 的 `CORS_ALLOWED_ORIGINS` / `CORS_DESKTOP_ORIGINS` vars 删除；新增 env 只需要设 `SIGLA_ENV`。
- `eslint.config.mjs` block 12a（服务端运行时禁 import 裸包名）对 `@sigla/cors-policy` 开例外：它生来只服务 Worker、零 React 依赖，不是 context barrel。

## Rejected Alternatives

- **testnet allowlist 追加 localhost 固定端口**：端口一变就要改配置，dev-slot 的 7001+i 槽位永远追不上。
- **继续用 env 字符串 allowlist，只是两个 Worker 都改成读 vars**：两份配置靠人工保持一致，漏一个 env 的症状是「curl 全绿、浏览器全红」，只能部署后发现。
- **用 `HL_NETWORK` 判定**：把链网络和部署环境混在一起；本地 wrangler dev 与 staging 也分不开。
- **localhost 只在 Worker 跑在 localhost 时放行（bot 旧做法）**：等于强制本地起 Worker，正是要消除的开发成本。
