---
status: accepted
date: 2026-11-22
supersedes: []
amends:
  - 0283-ops-console-cloudflare-access-operator-directory-and-operator-persona
superseded_by: []
amended_by: []
codified_in:
  - ARCHITECTURE.md
  - apps/ops/AGENTS.md
  - docs/runbooks/social-moderation.md
  - apps/server/AGENTS.md
---

# 0369. 运营台改自建邮箱 OTP + TOTP 会话，公网可达、不依赖 Cloudflare Zero Trust

Date: 2026-11-22

## Status

Accepted（2026-11-22，大佬在会话中拍板「不需要 Cloudflare Zero Trust，公网就能登录」，方案选邮箱 OTP + TOTP；SIG-259~263 落地后转 accepted，其中 §8 的限流方案按 SIG-263 实测改了实现位置）。部分取代 [0283-ops-console-cloudflare-access-operator-directory-and-operator-persona](./0283-ops-console-cloudflare-access-operator-directory-and-operator-persona.md) §3（鉴权）与 Consequences 的「实现前置（人工）」一条；§1 / §2 / §4–§8 不动。

落地票：父票 SIG-258（子票 SIG-259 身份模型 / SIG-260 认证后端 / SIG-261 鉴权门切换 / SIG-262 登录 UI / SIG-263 部署）。

现行规则落在：`ARCHITECTURE.md`（运营台壳的鉴权描述）、`apps/ops/AGENTS.md`（登录面 / 构建 / 部署）、`docs/runbooks/social-moderation.md`（登录、首个管理员、恢复与排障）、`apps/server/AGENTS.md`（运营 API 的承载与 secrets 指针）。

## 背景

ADR-0283 §3 把运营台登录交给 Cloudflare Access + 公司 SSO，origin 每请求验 `Cf-Access-Jwt-Assertion`。这套设计上线前需要一串人工前置：建 Zero Trust 组织、接公司 SSO IdP、两网各建一个 Access 应用（保护整个 `ops.<env>` 主机名含 `/api/ops/v1/*`）、要求 MFA 的策略、填 `OPS_ACCESS_TEAM_DOMAIN` / `OPS_ACCESS_AUD`。这些前置至今没做，`docs/runbooks/social-moderation.md` 记着「线上没有可用的运营入口」；运营台代码（SIGLA-2310 / 2311 / 2313 / 2314 / 2345）写了但发不出去，`dig ops.sigla.pro` / `dig ops.testnet.sigla.pro` 无记录。

约束与现状：

- 运营台承载举报证据、私信正文、社交撤权、取缔群等动作，鉴权强度不能降到消费者钱包会话（ADR-0283 Context 已论证）。
- 运营 API 与运营台同源（`ops.<env>/api/ops/v1/*`），因此可以用 `HttpOnly` cookie 承载会话；ADR-0222「只带 Bearer、不带 cookie」约束的是跨域公共 API，不适用于同源内部壳。
- 仓库已有可复用的会话范式：`user_sessions` 存 43 位不透明 token 的 hash、带过期；`login_challenges` 存一次性 challenge。运营台会话照此实现，不新造 token 体系。
- 仓库没有任何发信设施：`apps/server` 无邮件依赖，`sigla.pro` 无 MX / SPF / DMARC 记录。OTP 需要从零建发信域名。
- Zero Trust 之外可供选择的身份源有三类：自建凭据（passkey / OTP）、外部 OIDC（Google Workspace / Entra / GitHub）、钱包账号。大佬选了「不依赖 Cloudflare，也不引入外部 IdP」的邮箱 OTP + TOTP。

## 决定

1. **身份权威仍在 `operators` 表**（`contexts/users`，ADR-0283 §4 不变），但主键身份列从 Cloudflare Access `sub` 换成**规范化邮箱**（trim + 小写，唯一）。一个邮箱对应一个运营人员，邮箱只作登录标识与对账，`operatorId` 仍是审计主键。

2. **登录 = 邮箱 OTP + TOTP 双因子**：
   - 第一因子：6 位数字验证码，发到该运营人员的邮箱；10 分钟过期，单邮箱同时只有 1 个有效码，最多 5 次尝试后作废，DB 只存码的 hash。
   - 第一因子通过后发一个 5 分钟、单次使用的 challenge token（不入 cookie，只放响应体），第二因子用它 + TOTP 码完成登录。
   - 只发验证码，**不发可点击的登录链接**：链接会被转发、被邮件网关预取，等于把第一因子变成可劫持的 bearer。
   - 运营人员目录里不存在或 `status != active` 的邮箱，服务端返回与正常流程**完全相同**的响应，只是不发信（防枚举）。

3. **会话用 `__Host-sigla_ops` cookie**：43 位随机不透明 token，DB 只存 SHA-256；`HttpOnly` + `Secure` + `SameSite=Strict` + `Path=/`；12 小时绝对过期，不做滑动续期；登出即删行。origin 每请求按 token 查会话，再查运营人员目录：会话无效 401，人不存在或停用 403（`OPERATOR_DENIED`）。CSRF 由 `SameSite=Strict` + `Origin` 校验 + 自定义请求头承担。

4. **`/api/ops/v1/auth/*` 是唯一无需会话的运营接口**（`otp/start`、`otp/verify`、`totp`、`totp/enroll/*`、`recovery`、`logout`、`me`）。其余 `/api/ops/v1/*` 仍是 fail closed：无会话 401、无权限 403。主机名门 `OPS_HOSTNAME` 保留——运营 API 只在运营台主机名上存在，公共 API 主机一律 404。

5. **凭据静态加密**：TOTP secret 用 AES-GCM 加密后存 D1，密钥走 `OPS_CREDENTIAL_KEY`（`wrangler secret`）；恢复码与 OTP 只存 hash。任何密钥未配置 = 认证接口 503（fail closed）。

6. **恢复路径必须先于上线存在**：注册 TOTP 时一次性下发 8 个恢复码（展示一次，只存 hash，用一条少一条）；`access_admin` 可重置其他运营人员的 TOTP；唯一 `access_admin` 丢设备时用恢复码进门。恢复码与重置都写 `ops_audit`。首个权限管理员的种子仍走 runbook 直写 D1，不进迁移。

7. **发信走 Resend（HTTP API）**，密钥 `RESEND_API_KEY`；发信域名与 DKIM / SPF 由部署配置，testnet 与 mainnet 可用同一发信域但不同 From 显示名。代码只依赖 `MailSender` 端口，适配器住 `contexts/users` 的 infrastructure（出站 ACL），binding 由 `apps/server` 注入；本地开发用终端打印代替发信，仍走同一条验证码生成与校验路径，不提供绕过开关。

8. **公网暴露的防滥用**：`otp/start` 单 IP 每 10 分钟固定窗口 5 次，计数落 USER_DB `ops_auth_throttle`（键是 IP 的 SHA-256，不存明文 IP），跨请求 / 跨 isolate 一致；单邮箱 60 秒发码间隔由 `ops_otp_codes.created_at` 保证，`otp/verify` 与第二因子的尝试次数由 challenge 的 `attempts` 上限保证。**不配 Cloudflare 边缘 Rate Limiting Rules**：`sigla.pro` 是 Free plan，`http_ratelimit` 阶段只允许 1 条规则且已被 SIGLA-2444 的 webhook 规则占用（API 回 `50001: 2 out of 1`），共用一条又切不开阈值——故限流下沉 Worker。`otp/start` 仍过一次 Turnstile；登录成功、失败、恢复码使用、TOTP 重置都进审计（沿用 ADR-0283 §7 的 `ops_audit`）。静态页公开可读但 `noindex`，CSP 不变。

9. **Access 链路整体删除，不留双鉴权**：`apps/server/src/platform/accessJwt.ts`、`accessTestIssuer.ts` 及其测试，`OPS_ACCESS_TEAM_DOMAIN` / `OPS_ACCESS_AUD` 两个 binding，`apps/ops/scripts/devAccessIssuer.ts` 一并删除；`opsAccess.ts` 重写为「主机名门 + 会话解析 + 目录查人」。测试夹具改为直接种 `ops_sessions`。

10. **数据模型**：`operators` 去掉 `access_sub`，`email` 加唯一约束；新增 `ops_credentials`（operator_id、kind=`totp`、加密 secret、confirmed_at）、`ops_recovery_codes`（hash、used_at）、`ops_login_challenges`（OTP 与二因子 challenge，带过期与尝试计数）、`ops_sessions`（token hash、expires_at、created_at、user_agent）、`ops_auth_throttle`（`otp/start` 的单 IP 固定窗口计数）。

11. **不做 SSE / 长连接鉴权改造**：运营台是普通请求-响应 SPA，cookie 足够；将来若有流式接口，另开票走同源 cookie 校验。

## 考虑过的选项

- **保留 Cloudflare Access（ADR-0283 现状）**：能力足够、代码已写好，但前置卡在人工建 Zero Trust 组织与接 IdP，两网各一套 Access 应用；大佬明确要求不依赖 Zero Trust。否决。
- **Passkey / WebAuthn 作唯一因子**：强度最高（抗钓鱼、无密码、自带 MFA），且不需要发信设施。但需要新增 WebAuthn 注册/登录实现与一次性注册码分发，团队已有 TOTP 使用习惯；大佬选 OTP + TOTP。保留为将来加第二因子或替换第一因子的路。
- **外部 OIDC（Google Workspace / Entra / GitHub）**：SSO 与 MFA 都交给 IdP，实现最省。但身份权威外包给第三方，仍需一次 OAuth client 注册与管理员权限，且「公网登录」的诉求本身不需要外部 IdP。否决。
- **复用 Sigla 钱包账号 + 运营白名单**：钱包会话没有 MFA（ADR-0283 Context 已论证），且丢手机等于能取缔群。否决。
- **每人一把长期 Bearer**：无 MFA、离职要人工轮换、泄露无感知。否决。
- **Cloudflare 自家 Email Service 发信**：少一个第三方，但资格与配额不确定，团队已有 Resend 可用；端口化后换适配器成本很低。暂不选。
- **共享运营密码**：审计追不到人，与 ADR-0283 §4 的一人一目录冲突。否决。

## 后果

- **运营台可公网访问**：`ops.sigla.pro` / `ops.testnet.sigla.pro` 不再需要 Access 应用，DNS 与 Worker route 直接绑；代价是整个主机名暴露在公网，登录端点必须持续盯限流与异常（新增攻击面：OTP 轰炸、邮箱接管、TOTP 钓鱼）。
- **邮箱成为第一因子的单点**：邮箱被接管只拿到第一因子，仍需 TOTP 才能进门；但邮箱不可用（离职回收、发信被拦）会阻断登录，恢复码与 `access_admin` 重置是唯一退路。
- **新增发信依赖**：Resend 账号、发信域名 DKIM/SPF、月度配额（免费 3k/月）与可达性监控；`sigla.pro` 需要新增邮件相关 DNS 记录。
- **能力回退**：失去 Access 提供的 IdP 统一离职停号、设备姿态检查、按应用策略。离职 = 目录置 `disabled`（60 秒内生效）+ 停邮箱；没有「组织级 SSO 一次踢掉所有设备」。
- **代码量净减**：删掉整条 Access JWT 验签链路（约 450 行含测试），新增认证用例与四张表；`apps/ops` 各业务页面不变（`c.var.operator` 形状保持）。
- **SPA 多登录流程**：运营台首次出现未登录态与 TOTP 注册页；本地开发从「fake Access issuer」改为「终端打印验证码」。
- 运营台部署不再是「随 SIGLA-2309 一起挂」：DNS、Worker route、`OPS_HOSTNAME`、`RESEND_API_KEY`、`OPS_CREDENTIAL_KEY`、首个 `access_admin` 种子可由一张部署票一次做完。
