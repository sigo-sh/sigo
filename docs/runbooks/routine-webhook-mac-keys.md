# Routine webhook MAC key 轮换与退役（运营）

Routine 入站 webhook 地址的路径令牌由 bot Worker 用一组带版本号的 MAC key 签名（ADR-0305 §3，SIGLA-2442）。本文是部署方的操作手册：常规换 key、怀疑泄露时退役旧版本、通知受影响用户。

## 固定事实

- 地址形状：`POST https://hooks.<env>/v<n>/<user_id>.<raw>.<mac>`。`/v<n>/` 就是签它的 key 版本；`mac` = HMAC-SHA256(key_n, `user_id.raw`)。
- key 环是 bot Worker secret `ROUTINE_WEBHOOK_MAC_KEYS`，JSON `{ "<n>": "<base64url 32 字节>" }`，**独立于凭证 KEK**（换 KEK 不碰它）。
- Worker 同时验环里**所有**版本；新令牌一律签在**最高**版本上。某版本从环里删掉 = 用它签的地址全部在 MAC 这步 404（不进 DO、不记来件）。
- 所有者 DO 只存 `SHA-256(raw)` + 末 4 位 + `key_version`（`routine_webhook_tokens`），不存 key、不存完整地址。
- 两网 Worker：testnet `sigla-bot-testnet`（`hooks.testnet.sigla.pro`）/ mainnet `sigla-bot-mainnet`（`hooks.sigla.pro`）。mainnet 操作先找大佬确认。
- secret 的权威副本：testnet 在 `~/.sigla/routine-webhook/testnet-mac-keys.json`（600）。**改 secret 永远是「在副本上改 → 整串重录」**，wrangler 读不回 secret 原文，丢了副本就只能全量退役。

## 常规轮换（不让任何地址失效）

用于定期换 key、或新 key 环上线。旧地址照常可用，只有之后新生成 / 重新生成的地址签在新版本上。

1. 在副本里加一个更高版本，旧版本原样保留：

   ```bash
   node -e '
     const fs = require("fs"), p = process.argv[1];
     const ring = JSON.parse(fs.readFileSync(p, "utf8"));
     const next = Math.max(...Object.keys(ring).map(Number)) + 1;
     ring[next] = require("crypto").randomBytes(32).toString("base64url");
     fs.writeFileSync(p, JSON.stringify(ring), { mode: 0o600 });
     console.log("added v" + next);
   ' ~/.sigla/routine-webhook/testnet-mac-keys.json
   ```

2. 整串重录（在 `apps/bot` 下，用本包的 wrangler；mainnet 加 `--env mainnet`）：

   ```bash
   apps/bot/node_modules/.bin/wrangler secret put ROUTINE_WEBHOOK_MAC_KEYS < ~/.sigla/routine-webhook/testnet-mac-keys.json
   ```

3. 验证：在任一 webhook Routine 设置里「重新生成」，弹窗地址应是 `/v<新版本>/`；设置面掩码同样显示新版本。旧地址发一条请求仍 202（或按 Routine 状态 409 / 422），不是 404。

## 怀疑泄露：退役旧版本

触发条件：某个 key 版本可能外泄（secret 误入日志 / 仓库 / 截图，或副本所在机器失守）。退役是**不可逆的止血**——用该版本签的所有地址立即 404，用户必须重新生成。

1. 先按「常规轮换」加一个新版本并录入，确认新地址签在新版本上（否则退役后连新地址都签不出来）。
2. 记下受影响用户名单（见下节），**再**退役：从副本删掉泄露的版本，整串重录。
3. 验证：用退役版本签的旧地址发请求 → 404 `{"error":"NOT_FOUND"}`；新生成的地址 → 202。
4. 通知受影响用户重新生成（见下节）。
5. 写事故记录：泄露版本号、退役时刻、受影响人数、通知方式。

注意：MAC 不过的请求不进 DO，所以退役后**投递记录里看不到**这些失败请求（与「令牌作废后 30 天内记 `unknown_token`」不同，后者是 DO 内的令牌级作废）。用户侧唯一信号是外部系统收到 404，所以必须主动通知。

## 受影响用户与通知

- 受影响 = 名下有**签在退役版本上、且没作废**的令牌的所有者（`routine_webhook_tokens.key_version = <n> AND revoked_at IS NULL`）。令牌在各所有者 DO 里，**v1 没有跨 DO 的枚举工具**；退役前用 Workers Logs 的 `routine_webhook_request` 事件（只含 `outcome` 与 `user_id`）取近 30 天出现过的 `user_id` 作名单，覆盖仍在用的外部 alert。
- 通知内容：「你的 Routine webhook 地址因安全原因已失效。请打开该 Routine 的设置，点『重新生成』，把新地址逐个粘回 TradingView / 脚本里的 alert。」
- 通知渠道：v1 没有运营侧按名单推送的入口；按名单走运营公告 / 邮件。建好按名单推送后改为推送。
- 用户自助止血（不需要运营）：设置面「重新生成」= 立即作废旧令牌、签新令牌；「撤销」= 只作废不签发。两者任意已登录端都能做。
