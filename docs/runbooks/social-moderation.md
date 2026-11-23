# 社交审核（运营）

App Store 1.2 要求 UGC 产品具备：举报、证据留存、24 小时内处置、可撤销滥用者的社交权限、图片 CSAM 扫描。本文是运营侧的处置手册，覆盖私信与群（ADR-0252 §8、ADR-0282 §5 / §8）；运营台与鉴权见 ADR-0283 与 ADR-0369（SIGLA-2310 起，原 `dm-moderation.md` 并入本文）。

## 固定事实

- 举报对象：私信消息 / 群消息 / 用户 / 群（`content_reports.target_kind`）。消息举报会冻结证据快照：正文、卡片快照、附件元数据；私信图片复制到私有 R2 `dm-evidence/<reportId>/<position>`，群图片复制到 `group-evidence/`。**发送者之后撤回不会删除证据副本**。
- 同一举报人对同一目标重复举报幂等，返回首次的 `reportId`。
- 运营接口只在运营台主机名上存在：`https://ops.testnet.sigla.pro/api/ops/v1/*`（testnet）/ `https://ops.sigla.pro/api/ops/v1/*`（mainnet）。公共 API 主机（`api.*`）上一律 404。
- 鉴权 = 自建会话 + 运营人员目录（USER_DB `operators`，ADR-0369 §3）：邮箱 OTP + TOTP 登录后拿 `__Host-sigla_ops` cookie（12 小时绝对过期、`HttpOnly` + `Secure` + `SameSite=Strict`）。每个请求由 Worker 按 cookie 查 `ops_sessions`（未过期）再现查目录：无 / 过期会话 401 `UNAUTHORIZED`，目录无人或已停用 403 `OPERATOR_DENIED`；非 GET 还要求 `Origin` 等于 `OPS_HOSTNAME` 推导出的 origin（线上 `https://…`，本地 `OPS_HOSTNAME=localhost` / `127.0.0.1` 用 `http`）。**没有任何共享 token**（旧 `SOCIAL_OPS_TOKEN` 已删除）。
- 处置人一律记为调用方的 `operatorId`；处置原因必填，写 `ops_audit`。打开举报详情（证据 + 上下文）写一条 `ops_access_log`。审计与访问日志在运营台「Audit log」「Access log」页按人 / 按目标查。

## 前置配置（部署方）

| 名称 | 位置 | 用途 | 缺失行为 |
|---|---|---|---|
| `OPS_HOSTNAME` | `apps/server/wrangler.jsonc` vars | 运营路由只认的主机名 | 运营接口处处 404 |
| `OPS_CREDENTIAL_KEY` | server secret（base64 的 32 字节） | TOTP secret 的 AES-GCM 密钥 | TOTP / 注册 / 重置端点 503 |
| `TURNSTILE_SECRET` | server secret | `auth/otp/start` 的 Turnstile 校验 | `otp/start` 503 |
| `VITE_TURNSTILE_SITE_KEY` | `apps/ops/release-env/<network>.json`（构建期） | 登录页的 Turnstile widget | 构建失败；产物里缺失则登录页 fail closed（无法提交） |
| `RESEND_API_KEY` / `OPS_MAIL_FROM` | server secret / vars | 发 OTP 邮件（发信域 `mail.sigla.pro`） | 非 local 环境 `otp/start` 503 |
| Worker route `ops.<env>/api/ops/v1/*` → `sigla-api-*` | `apps/server/wrangler.jsonc` `routes` | 运营 API 与静态页同源 | 运营台调不到 API |
| `sigla-ops-*` 静态资源 Worker + `ops.<env>` custom domain | `apps/ops/wrangler.jsonc` | 运营台页面 | 页面 404 / 无法访问 |
| `ops_auth_throttle`（USER_DB 迁移 0003） | D1 迁移（发布管线 expand phase） | `otp/start` 单 IP 5 次/10 分钟 | 发码端点 500 |
| `SOCIAL_REPORT_WEBHOOK` | server secret | 新举报通知团队（飞书自定义机器人同形） | 只写结构化日志 `dm_report_created` |
| `CSAM_SCANNER_URL` / `CSAM_SCANNER_TOKEN` | server secret | 图片上传前 CSAM 扫描 | 生产 fail closed（上传 503）；staging / local 未配置时放行 |

`CSAM_SCANNER_URL` 的最小契约：`POST` 图片字节，`Content-Type` = 图片 MIME，回 `{ "verdict": "clean" | "match" }`。命中回 422 `IMAGE_REJECTED`，字节不落 R2，并写 `dm_csam_match` 结构化日志。

> 防滥用是应用层：`otp/start` 单 IP 每 10 分钟 5 次（D1 `ops_auth_throttle`，跨 isolate），单邮箱 60 秒发码间隔，单码 5 次尝试。**没有** Cloudflare 边缘 Rate Limiting Rules——Free plan 的 `http_ratelimit` 只有 1 条，已被 webhook 规则占用（ADR-0369 §8）。

## 首个权限管理员（部署者，一次性）

目录里至少要有一个 active 的权限管理员才能在运营台加人；第一个由部署者直写，不进迁移文件（ADR-0283 §4）。

1. 选人（首个权限管理员由团队指定，需长期在职、能接收 `mail.sigla.pro` 发出的邮件），取其工作邮箱（即登录标识，目录里唯一、规范化为 trim + 小写）。
2. 确认两网 USER_DB 已跑到 `0003_ops_auth_throttle`（发布管线的 expand phase 自动 apply；手动核对：`pnpm exec wrangler d1 migrations list USER_DB --remote [--env mainnet]`）。
3. 写入目录（`<EMAIL>` / `<NAME>` 按实际替换；邮箱小写）：

   ```bash
   cd apps/server
   NOW=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
   pnpm exec wrangler d1 execute USER_DB --remote [--env mainnet] --command \
     "INSERT INTO operators(operator_id,email,display_name,role,status,created_at,updated_at)
      VALUES ('$(uuidgen | tr A-Z a-z)','<EMAIL>','<NAME>','access_admin','active','$NOW','$NOW')"
   ```

3. 此人首次登录用邮箱 OTP + TOTP：第一因子发到该邮箱，第二因子在运营台「注册 TOTP」页扫码，一次性拿到 8 个恢复码（只显示一次）。
4. 此后入职 / 离职 / 改角色都在运营台「Operators」页做（只有权限管理员看得到），每次变更写 `ops_audit`。离职 = 邮箱停用 + 目录置 Disabled（会话当场失权，不用等过期）；行不删除。丢 TOTP 设备 = 用恢复码登录，或由另一位权限管理员在 Operators 页重置 TOTP。

运营角色（ADR-0283 §5）：审核员 `reviewer`（处置举报）< 运营主管 `lead`（再加无期限撤权 / 解除撤权、群标识、配置）< 权限管理员 `access_admin`（再加运营人员管理）。

## 账号维护与故障排查

### 停用 / 离职

在运营台 Operators 页把该人置 `Disabled`（行不删）。会话门每请求现查目录，**下一发请求即 403 `OPERATOR_DENIED`**，不用等 cookie 过期；同时按 IT 流程停掉邮箱。恢复码与 TOTP 凭据保留在库里，重新启用即可继续用。

### 重置某人的 TOTP（`access_admin`）

- 前提：自己的会话已完成第二因子；单因子会话（刚首登、还没注册 TOTP）调这个端点回 403 `TOTP_ENROLLMENT_REQUIRED`——先用恢复码或自己的 TOTP 完成第二因子。
- 运营台 Operators 页 → 目标人 → Reset TOTP（备注必填）；命令行同形：

  ```bash
  ops_curl -X POST -H "Content-Type: application/json" \
    -d '{"operatorId":"<operatorId>","note":"lost device"}' \
    "$OPS_API/auth/totp/reset"
  ```

- 效果（同一批落笔）：删 `ops_credentials`、作废该人未用恢复码、吊销其全部会话（当场 403）、写 `ops_audit` 动作 `ops_totp_reset`。对方下次登录回到「首次登录 → 强制注册 TOTP」，旧 authenticator 里的条目已失效，提醒其删除。

### 恢复码用尽 / 唯一 `access_admin` 丢设备

- 注册 TOTP 时一次性下发 8 个恢复码，用一条少一条；剩余数量：

  ```bash
  cd apps/server
  pnpm exec wrangler d1 execute USER_DB --remote [--env mainnet] --command \
    "SELECT count(*) FROM ops_recovery_codes WHERE operator_id='<operatorId>' AND used_at IS NULL"
  ```

- 还有恢复码：登录页走 recovery code，一次一条；同一条复用、伪造都回 401 `RECOVERY_INVALID`。
- 全用尽且唯一的 `access_admin` 丢了设备：**没有自助路径**。按顺序处理：
  1. 还有另一位 `access_admin` → 让其在运营台重置丢设备者的 TOTP。
  2. 没有可用管理员 → 由部署者临时种 / 提升一个 `access_admin` 账号（上文「首个权限管理员」的 SQL，或 `UPDATE operators SET role='access_admin', status='active', updated_at=...`），用它登录后重置原账号 TOTP。
  3. 用完把临时账号置 `Disabled`（行保留，审计能对上）。

### 发信失败排查（收不到验证码）

1. `otp/start` 对「目录里没有 / 已停用 / 正常」回同一个 200（防枚举），先确认目录里有 **active 且邮箱小写规范化** 的人。
2. 看 Worker 日志：`pnpm -F server exec wrangler tail sigla-api-<env>` 过滤 `[ops-auth] otp mail failed`——发信失败只进日志、不回给客户端。
3. Resend 控制台：`mail.sigla.pro` 域状态须 Verified，Sending 日志看收件人 / 退信；`RESEND_API_KEY` 或 `OPS_MAIL_FROM` 缺失时 `otp/start` 直接 503（fail closed，不会静默不发）。
4. 同一邮箱 60 秒内重复请求不再发第二封（旧码仍有效）；`otp/start` 单 IP 5 次/10 分钟超限回 429（见下节）。
5. 收件侧进垃圾箱 / 被网关拦：核对 Resend 域页的 SPF / DKIM / DMARC 状态，别先改代码。
6. 本地开发不发真邮件：验证码打印在 `pnpm -F server dev` 终端。

### 限流命中排查（429 `TOO_MANY_REQUESTS`）

- 规则：`otp/start` 单 IP 每 10 分钟固定窗口 5 次（D1 `ops_auth_throttle`，跨请求 / 跨 isolate）；另有单邮箱 60 秒发码间隔与单码 5 次尝试。
- 公司 NAT / VPN 下多人同时登录会共享同一个出口 IP 配额——这是预期，先等窗口过去或换出口。
- Worker 日志里命中会打 `[ops-auth] otp/start rate limited <bucket 前 12 位> <窗口起点>`（`wrangler tail sigla-api-<env>`）——桶是 IP 的 SHA-256，不含明文。
- 看当前窗口计数（表里不存明文 IP，只有 IP 的 SHA-256）：

  ```bash
  cd apps/server
  pnpm exec wrangler d1 execute USER_DB --remote --command \
    "SELECT window_start, hits FROM ops_auth_throttle ORDER BY window_start DESC LIMIT 20"
  ```

- 确认是误伤要立刻放行：删那一行 `DELETE FROM ops_auth_throttle WHERE bucket='<sha256>'`（先算 `sha256("ops-otp-start:ip:<IP>")` 的 hex）。**不要清整表**——那会把攻击者的计数一起清掉。
- 调阈值改 `contexts/users/src/domain/operators/opsAuth.ts` 的 `OPS_OTP_START_PER_IP_LIMIT` / `OPS_OTP_START_WINDOW_MS`，随 server 发布生效。不回到 Cloudflare 边缘规则（Free plan 只许 1 条，已被 webhook 占用）。

### `OPS_CREDENTIAL_KEY` 轮换 / 丢失

- 用途：AES-GCM 加密 TOTP secret（`ops_credentials.secret_ciphertext`）。**丢失 = 全库 TOTP secret 解不开，所有运营人员必须重置 TOTP**：有另一位管理员就逐个重置；唯一管理员用恢复码进门后重置自己；没有恢复码则按上节临时种账号。密文无法离线恢复。
- **不要直接 `wrangler secret put` 覆盖**：代码只认一把 key，覆盖后新 secret 与存量密文不配套。轮换需要「新 + 旧 key 双读 → 重新加密全表 → 删旧」的过渡版本，目前没有这条路径——要轮换另开票实现，别手拍。
- 备份：凭据在 `~/.sigla/ops-auth/`（权限 600，未进仓库）；挪进密码管理器后删除本地副本。两网 `OPS_CREDENTIAL_KEY` 各自独立，不共用。
- `RESEND_API_KEY` / `TURNSTILE_SECRET` 是外部凭据，可独立轮换：控制台建新值 → `wrangler secret put` → 作废旧值；不需要动 TOTP secret。

## 命令行访问

脚本与命令行用本人的会话（一人一 cookie），不用任何共享凭据。

1. 在运营台登录页（`https://ops.testnet.sigla.pro`）用邮箱 OTP + TOTP 登录（`auth/otp/start` 要过 Turnstile，命令行拿不到 token，所以登录走浏览器）。
2. 从浏览器 DevTools → Application → Cookies 复制 `__Host-sigla_ops` 的值（`HttpOnly` 只挡 JS，不挡 DevTools），存进 shell：

```bash
OPS_API=https://ops.testnet.sigla.pro/api/ops/v1
OPS_ORIGIN=https://ops.testnet.sigla.pro
export OPS_COOKIE='<粘 __Host-sigla_ops 的值>'
# 非 GET 必须带 Origin（会话门外还有 CSRF 校验）；GET 带上也无害。
ops_curl() {
  curl -sS -H "Cookie: __Host-sigla_ops=$OPS_COOKIE" -H "Origin: $OPS_ORIGIN" "$@"
}
```

会话 12 小时绝对过期、登出即失效；过期后回 401 `UNAUTHORIZED`，重新走一次登录。别把 cookie 落进仓库或日志（`curl -v` 会把 `Cookie` 头打出来）。

## 每天做什么

1. 打开举报队列（诈骗类置顶，其余最早的在前）：

   ```bash
   ops_curl "$OPS_API/reports?status=open&limit=50"
   ```

2. 认领一条举报（防两个人同时处理；重复认领会回 409 `REPORT_CLAIMED`）：

   ```bash
   ops_curl -X POST "$OPS_API/reports/<reportId>/claim"
   # 让出：ops_curl -X DELETE "$OPS_API/reports/<reportId>/claim"
   ```

3. 看一条举报与被举报消息前后各 5 条（含已撤回墓碑）——这一步会写访问日志：

   ```bash
   ops_curl "$OPS_API/reports/<reportId>"
   ```

   返回 `report.evidence`（冻结快照）、`context`（按 seq 升序）与 `stats`（举报人数 / 原因分布）。

4. 在详情里直接处置（群消息删 / 标待审 / 恢复；群成员禁言 / 移出 / 封禁；`reason` 为原因类别）：

   ```bash
   ops_curl -X POST -H "Content-Type: application/json" \
     -d '{"action":"message_remove","reason":"scam","detail":"<补充说明>"}' \
     "$OPS_API/reports/<reportId>/actions"
   ```

   处置成功后落 `content_dispositions`，被处置者从群通知里可发起申诉；**运营申诉队列自动排除本人做过的原处置**。

5. 判定为重度违规 → 撤销发送者的社交权限（带到期三个角色都可、无期限与解除只给运营主管及以上；立刻生效：私信 availability 恒 denied、open 403、在线连接断开；群内发言被拒 `SOCIAL_SUSPENDED`）：

   ```bash
   ops_curl -X PUT -H "Content-Type: application/json" \
     -d '{"suspended":true,"reason":"scam","note":"<备注>","durationSeconds":604800}' \
     "$OPS_API/users/<senderUserId>/dm-suspension"
   ```

   `reason` 是原因类别（spam / harassment / scam / illegal / impersonation / other），`note` 必填、写进审计。审核员只能 1 / 7 / 30 天（`durationSeconds` 86400 / 604800 / 2592000），省略 `durationSeconds` = 无期限（运营主管及以上）。到期自动失效；撤权中再撤 409 `ALREADY_SUSPENDED`。解除（运营主管及以上）：

   ```bash
   ops_curl -X PUT -H "Content-Type: application/json" \
     -d '{"suspended":false,"note":"<备注>"}' \
     "$OPS_API/users/<senderUserId>/dm-suspension"
   ```

6. 处置举报本身（三个角色都可；处置人自动记为本人 `operatorId`）：

   ```bash
   ops_curl -X POST -H "Content-Type: application/json" \
     -d '{"status":"resolved","reason":"<原因>"}' \
     "$OPS_API/reports/<reportId>/status"
   ```

   `resolved` = 违规已处理；`dismissed` = 举报不成立。两条都算已处置，保留 1 年后由 cron 清理（cron 尚未接线，见 `docs/data/social-db`）。

7. 误封 / 申诉通过 → `{"suspended":false,"reason":"<原因>"}` 恢复。恢复不会补发撤权期间被拒的消息。

## 申诉

- 用户在被处置通知里「Appeal」，7 天内、每个处置一次；`POST /appeals`（用户会话，不走运营台）。
- 自建群 staff 的处置进本群 admin 队列；其余（运营 / AutoMod / 自动群与官方群）进运营队列，72 小时内答复。
- 队列：`GET /appeals?status=open`；详情 `GET /appeals/<appealId>`（写访问日志）。
- 复核：`POST /appeals/<appealId>/decision`，`{"decision":"accepted"|"rejected","reason":"<必填>"}`。**不能复核本人做过的原处置**（409 `APPEAL_REVIEWER_CONFLICT`）。
- 成立即撤销可回滚的处置（解除禁言 / 解封 / 恢复待审 / 解除社交撤权），并给处置打 `false_positive`（误判样本）；删消息与移出无法恢复，仍记撤销与误判标。

举报队列、证据详情与申诉队列三页在运营台；带到期的社交撤权（审核员 ≤ 30 天）随 SIGLA-2313。

## 24 小时时限

- 新举报同时写结构化日志并发 `SOCIAL_REPORT_WEBHOOK`；值班同学当天清空 `open` 队列。
- 证据不因发送者撤回而消失；需要复核图片时由工程从私有桶取（`dm-evidence/<reportId>/<position>` / `group-evidence/`），不经客户端。
- 若某条举报需要中止处置（例如等待执法），保持 `open`，不要先 `dismissed`。

## 本地开发

`pnpm -F server dev`（:8787）+ `pnpm -F ops dev`（:7300）。vite 只把同源 `/api/ops/*` 代理到 :8787（cookie 同源才带得上）；鉴权是线上同一条自建会话，验证码在 `pnpm -F server dev` 的终端打印（本地 `SIGLA_ENV=local`，不发真邮件）。本地先种管理员：

```bash
cd apps/server
NOW=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
pnpm exec wrangler d1 execute USER_DB --local --config wrangler.local.jsonc --command \
  "INSERT INTO operators(operator_id,email,display_name,role,status,created_at,updated_at)
   VALUES ('$(uuidgen | tr A-Z a-z)','you@sigla.local','Local Admin','access_admin','active','$NOW','$NOW')"
```

然后在 `http://localhost:7300` 用这个邮箱拿终端里的验证码，首次登录会引导注册 TOTP。换人 = 种另一个邮箱再登录；没有登录绕过开关。
