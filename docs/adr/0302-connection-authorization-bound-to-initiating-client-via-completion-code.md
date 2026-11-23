---
status: accepted
date: 2026-11-14
supersedes: []
amends:
  - 0289-connection-auth-self-built-sealed-in-owner-do
superseded_by: []
amended_by: []
codified_in: []
---

# 0302. 连接授权绑回发起端：新账号先待确认，凭发起端通道送回的完成码确认后才落连接

Date: 2026-11-14

## Status

Accepted（[连接生命周期：多账号与别名、重新授权、断开与撤销、Reconnect 卡与推送](https://linear.app/forsigner/issue/SIGLA-2393)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍）。

**修订** [ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md) §4 第 3–4 步与 [ADR-0295](./0295-connections-page-owner-hub-and-per-shell-auth-handoff.md) §5（第 4 步、按端交接表）、§6（「发起端不解析任何回跳参数」）：回调对新外部账号不再直接落连接，回跳链接带一个完成码。

## Context

SIGLA-2391 的 security-review 留下一条残余风险（置信 6，mainnet 开放 Google connector 前必须修）：授权流没有绑定发起授权的那一端（RFC 6749 §10.12）。攻击者在自己的 Sigla 账号里发起 authorize，把拿到的真 Google 授权 URL 发给受害者；受害者同意后，回调凭 `state` 路由到攻击者的所有者 DO，受害者的日历连接落在攻击者名下，攻击者的 bot 从此能读受害者的日历。

2391 交接时建议的修法是「回调后草稿停在待确认，发起端带会话确认外部账号邮箱后才落凭据」。这一步本身需要（ADR-0295 §5 第 4 步的别名确认就在这里），但**单靠它挡不住上面的攻击**：攻击者就是发起端，他自己的会话照样能看到受害者的邮箱并点确认。要挡住它，确认这一步必须要求一样东西，只有「完成同意的那个浏览器 / App」能交给发起端，而转发授权链接的人拿不到。

三端的交接通道各不相同（ADR-0295 §5）：

- web：弹窗；回调落在 bot 域名，和发起页不同源。Google 授权页带 COOP，弹窗与 opener 可能被切到不同浏览上下文组，`postMessage` / `window.opener` 不可靠。
- mobile：`ASWebAuthenticationSession` / Custom Tabs，回跳 URL 只交还给开会话的那个 App。
- 桌面：系统默认浏览器，经 `sigla(-testnet)://` 深链回到 App，main 进程收得到深链全文。

cookie 绑定（授权前在 bot 域名种 cookie、回调时核对）只对 web 成立：mobile 与桌面发起 authorize 的请求不在后来完成授权的那个浏览器里。

## Decision

### 1. 回调对新外部账号只暂存，不落连接

- 回调换到 token、读到外部账号后：
  - **同一外部账号已有连接**（含已断开的，含 Reconnect）：照旧回调即落（写回同一连接，ADR-0289 §9）。这个账号本就属于这位所有者，不存在把别人的账号挂到自己名下的问题。
  - **重新授权指定了目标连接、换来的却是别的账号**：失败（`account_mismatch`），token 尽力撤销。
  - **新外部账号**：凭据照常密封（AAD 绑所有者与预分配的连接 id），**暂存在草稿行里**，草稿转 `confirming`，有效期从此刻重算 10 分钟。连接、凭据行、授予都不落。
- 草稿 `confirming` 时，`GET /connections/drafts/:id` 不返回外部账号——发起者在拿到完成码之前看不到别人的邮箱。

### 2. 完成码只经发起端自己的通道回去

回调为新账号现生成 32 字节随机完成码，所有者 DO 只存它的 SHA-256。回调的 302 落点（按加密 `state` 里的 `client`，不看 URL 参数）带上它：

| 发起端 | 落点 | 完成码怎么到发起端 |
|---|---|---|
| web | 发起页 origin 下的静态页 `/connect-done.html#c=<码>`（码在 fragment，不进任何服务器日志） | 该页经同源 `BroadcastChannel("sigla-connect")` 广播，发起页订阅收到；随后抹掉地址栏里的码、尝试关窗 |
| mobile | `sigla://connections/done?c=<码>` | 认证会话把回跳 URL 交还给开会话的 App |
| 桌面 | `/connect/done?app=desktop&c=<码>` → 页内链接 `sigla(-testnet)://connections/done?c=<码>` | main 校验形状后经 `deepLinks.onConnectReturn` 交给渲染层；仍不导航、不进深链白名单 |

- web 的 origin 取发起 `authorize` 请求的 `Origin`，**必须在本环境 CORS 白名单里**，否则拒绝发起（400）——不能让完成码被引到任意页面。
- 授权链接被转给别人时，同意发生在别人的浏览器 / 设备上：web 的广播只在别人的浏览器里、mobile 的回跳交给别人的 App（或无人接收）、桌面深链打开别人的 App。发起者拿不到完成码，草稿只会过期。

### 3. 确认要出示完成码

- `POST /connections/drafts/:id/review { code }`：完成码对得上（常量时间比较）才返回外部账号与默认别名，供确认弹窗显示（ADR-0295 §5 第 4 步）。
- `POST /connections/drafts/:id/confirm { code, alias? }`：完成码对得上才在同一个同步段里落连接（别名）、把暂存凭据原样写进 `connection_secrets`、按草稿勾选授予 `read`。别名被占回 409、草稿不动。
- 取消 `confirming` 草稿：删行，暂存凭据删前读出、尽力请厂商撤销。过期草稿的暂存凭据在下一次建草稿时清空。

## Considered Options

- **只做「发起端确认邮箱」（2391 交接建议）**：否决。攻击者就是发起端，确认这一步他自己能点，挡不住所述攻击；只能防误连自己的另一个账号。
- **cookie 绑定发起浏览器**：否决作通用方案。web 可行（bot 域名与 web 同站），mobile 与桌面发起请求的不是完成授权的那个浏览器，覆盖不了三端。
- **完成码经 `postMessage` 给 opener**：否决。Google 授权页的 COOP 会切断弹窗与 opener 的关系；`BroadcastChannel` 只依赖同源，不受影响（e2e 已在真浏览器跑通）。
- **完成码放在 query 交给 web 的 bot 域名「已完成」页**：否决。那一页与发起页不同源，交不过去。
- **重新授权同一账号也走确认**：否决。同一外部账号本就属于这位所有者，确认没有安全收益，还会让 Reconnect 卡失去「一步修好」（ADR-0295 §9）。

## Consequences

- DO v54：`connection_drafts` 重建（状态加 `confirming`、失败加 `account_mismatch` / `limit`，暂存凭据与外部账号列、完成码哈希、Reconnect 目标、web 发起端 origin）。
- `apps/bot`：`/connect/callback` 落点带完成码；新增 `POST /connections/drafts/:id/review` 与 `/confirm`；web 发起 `authorize` 要求白名单 Origin。
- web 加静态页 `public/connect-done.html` + `connect-done.js`（只用 `'self'` 脚本，符合现行 CSP）。
- `@sigla/desktop-bridge` 的 `DesktopDeepLinks` 加 `onConnectReturn`；桌面 main 认 `connections/done?c=<码>` 这一种 query。
- headless 交接端口三种都要交回完成码：`popup.onCompletion` / `session` 结局带 `code` / `external.onReturn(code)`。
- mobile 冷启动收到带码的回跳（授权途中 App 被杀）时码随之丢失，草稿过期，所有者重新连接一次；这是有意的取舍，不为它另存码。
