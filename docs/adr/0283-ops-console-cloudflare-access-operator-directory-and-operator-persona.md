---
status: accepted
date: 2026-11-10
supersedes: []
amends:
  - 0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection
superseded_by: []
amended_by:
  - 0369-ops-console-public-email-otp-totp-session-instead-of-cloudflare-access
codified_in: []
---

# 0283. 运营工具：独立运营台走 Cloudflare Access 按人鉴权，运营人员目录归 users，群内在场用一人一个运营账号

Date: 2026-11-10

## Status

Accepted（2026-11-10，SIGLA-2284，群聊 v1 wayfinder map SIGLA-2272；大佬授权 agent「结合产品形态与技术栈、借鉴开源与闭源竞品、不考虑历史负担、不怕改动大、按最佳实践」代拍）。回答 [ADR-0278](./0278-group-chat-domain-model-groups-channels-members-roles.md) Consequences、[ADR-0280](./0280-group-chat-auto-group-lifecycle-binding-materialize-archive.md) §6 / Consequences、[ADR-0282](./0282-group-chat-moderation-sync-rules-trust-tiers-reports-appeals.md) §4 / Consequences 留给「运营工具形态」的问题。

修订 [ADR-0252](./0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection.md) Addendum 的运营接口鉴权：共享 `SOCIAL_OPS_TOKEN` Bearer 作废，`/api/social/v1/ops/*` 并入本 ADR 的 `/ops/v1/*`（§8）。细化 ADR-0279 §3「运营人员的平台级管理权由 Worker 鉴权后作为调用方身份传给群 DO」：调用方身份的来源与形状由本 ADR 定（§3、§6）。

## Context

群聊 v1 要运营承接的动作已由前几份 ADR 定死：

- **自动群**（ADR-0280）：市场绑定的改绑 / 合并 / 拆分、模板编辑与单群覆盖、任命 moderator、挂标识、建官方群；
- **审核**（ADR-0282）：私信 + 群统一举报队列（24 小时时限、优先队列）、申诉队列（不能由原处置人复核）、取缔自建群、社交撤权、平台屏蔽词与链接白名单；
- **在群里出场**：运营在自动群 / 官方群里发言带官方标识（ADR-0280 §6），能用 `@全体`（ADR-0282 R9），运营私信带官方徽章（ADR-0282 §7）。

存量是两把共享 Bearer：`apps/server` 的 `SOCIAL_OPS_TOKEN`（私信审核，ADR-0252 Addendum）和 `apps/bot` 的 `COMPUTER_ADMIN_TOKEN`。共享 token 有四个问题：审计追不到人；「申诉换人复核」无从判定；没有 MFA；有人离职就得轮换全员的 token。另外，审核要看私信正文与证据图片，属于个人数据，读取本身也需要留痕。

几条硬约束：

- Sigla 用户身份是钱包证明（ADR-0249），用户会话不要求 MFA，设备丢失的风险由轮换与撤销兜底。这套强度对消费者账号合适，对能取缔群、撤销全平台社交权限的人不够。
- 技术栈全在 Cloudflare。Cloudflare Access（Zero Trust）可以按主机名和路径保护应用，在策略里要求 MFA，并把每个请求的身份以签名 JWT 放进 `Cf-Access-Jwt-Assertion` 头送到 origin；origin 必须自己验签名、`iss`、`aud`，证明请求确实经过 Access（<https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/>，<https://developers.cloudflare.com/cloudflare-one/access-controls/policies/>）。
- 两个 API Worker 跨域、只用 `Authorization: Bearer`、不带 cookie（ADR-0222）。

## Decision

### 1. 两个面：后台在运营台，群内在场用运营账号

运营的动作按「需不需要在群里以一个人的身份出现」分两个面：

| 面 | 承接什么 | 身份 |
| --- | --- | --- |
| **运营台（Ops Console）** | 一切平台级动作：举报队列、申诉、社交撤权、群标识、取缔、绑定 / 合并 / 拆分、模板与单群覆盖、建官方群、任命自动群 moderator、平台屏蔽词与链接白名单、运营人员管理 | Cloudflare Access + 公司 SSO（§3） |
| **运营账号（Operator Persona）** | 在群和私信里以运营身份出场：带官方徽章发言、`@全体`、群内内容处置（删消息、标待审、禁言、移出 / 封禁、慢速、防突袭、公告频道发言） | 一个绑定到运营人员的 Sigla 用户账号（§6） |

平台级动作**只在运营台**做，消费者 App 里没有入口。运营账号在 App 里的权限只覆盖 ADR-0282 §4 表里「群内」的那几列。这样，钱包会话强度的凭据最多能做到本群内的内容处置，碰不到全平台的开关。

### 2. 运营台：新的可部署壳 `apps/ops`

- **形态**：纯静态 web SPA，与 `apps/web` 同栈（Vite + React + `@sigla/uikit` / `@sigla/widgets`），不做 SSR，不做 mobile 版。只读 / 写 `apps/server` 的运营 API，**不直连 HL 签名**，不持有任何密钥。
- **域名**：`ops.sigla.pro`（mainnet）/ `ops.testnet.sigla.pro`（testnet），各自一个 Access 应用。运营台与对应网络的 server 一一对应，testnet 运营台看不到 mainnet 的数据。
- **API 与运营台同源**：`apps/server` 新增 `/ops/v1/*` 路由，经 Worker route 挂在 `ops.<env>/api/ops/v1/*`，与静态页受同一个 Access 应用保护。同源省掉跨域和第三方 cookie，也不用为运营 API 破 ADR-0222「不带 credentials」的规矩。`api.sigla.pro` 等公共 API 主机上的 `/ops/*` 一律 404：路由只认运营台主机名，Access 漏配了也打不开。
- **不另开 Worker**：运营用例就是 social / users 的 `/server` 门用例，挂在 `apps/server` 里复用同一套装配与 binding；单独开一个 Worker 只会多复制一份装配。
- 运营台不进 `apps/web` / `apps/mobile` 的包体，消费者 bundle 里没有运营代码，也不存在「改个 flag 就露出运营入口」的路径。

### 3. 运营台鉴权：Cloudflare Access + 公司 SSO，origin 每请求验 JWT

- **登录**：Access 应用接公司 SSO IdP，策略要求 MFA，不开 one-time PIN。Access 会话时长 12 小时。不用 Sigla 钱包账号登录运营台。
- **origin 验证**：`apps/server` 的 ops 中间件对每个 `/ops/v1/*` 请求读 `Cf-Access-Jwt-Assertion` 头：
  - 用 `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` 的公钥按 `kid` 验签（公钥按响应缓存头缓存）；
  - 校验 `iss` = team 域名、`aud` = 该环境运营台应用的 AUD tag（Worker 配置项 `OPS_ACCESS_TEAM_DOMAIN` / `OPS_ACCESS_AUD`）、未过期；
  - 用 `sub`（Access 用户 ID）查运营人员目录（§4）。目录里没有、或状态不是 `active` → 403。邮箱只做显示与对账，不作为主键。
  - 缺头、验签失败一律 401，不回退到任何 token。
- **没有服务 token**：运营动作必须有人。脚本与命令行用 `cloudflared access login` 拿运营人员本人的 JWT（runbook 的 `curl` 改成 `cloudflared access curl`），审计照样落到人。真正需要无人值守的任务（对账 cron、outbox）是服务端内部调用，不走 `/ops`。

### 4. 运营人员目录归 `contexts/users`

- **运营人员（Operator）**：Sigla 团队里有运营权限的人。权威在各网络 USER_DB 的 `operators` 表，领域规则归 `contexts/users`，经 `/server` 门发布：`operatorId`（不透明 ID）、Access `sub`、邮箱、显示名、运营角色（§5）、状态 `active | disabled`、绑定的运营账号 `userId`（可空，§6）、创建人与时间。
- 归 users 的理由：它和用户会话、设备会话同属「谁在访问、凭什么」，且运营账号就是一个 users 的用户。social 只消费「调用方是哪位运营人员、什么角色」。
- **不变量**：`sub` 唯一；一个运营账号至多绑一个运营人员、一个运营人员至多绑一个运营账号；任何时刻至少一个 `active` 的权限管理员；不能改自己的角色或状态。
- **入职与离职**：权限管理员在运营台加人（先在 IdP 开号，再在目录登记 `sub`）。离职 = IdP 停号（运营台当场进不去）+ 目录置 `disabled`（运营账号的运营权限在 §6 的缓存窗口内失效）。运营人员行不删除：审计要一直能解析出是谁。
- **首个权限管理员**由部署者按 runbook 用 `wrangler d1 execute` 写入，不进迁移文件。

### 5. 运营角色：固定三级，与群角色不同名

| 动作 | 审核员 `reviewer` | 运营主管 `lead` | 权限管理员 `access_admin` |
| --- | --- | --- | --- |
| 举报队列处置：删消息 / 标待审 / 恢复、禁言、移出、封禁（任何群、私信） | ✓ | ✓ | ✓ |
| 申诉复核（不能是原处置人） | ✓ | ✓ | ✓ |
| 社交撤权（带到期，≤ 30 天） | ✓ | ✓ | ✓ |
| 社交撤权（无到期）、解除任何社交撤权 | — | ✓ | ✓ |
| 群标识（官方 / 诈骗 / 冒充）、取缔与撤销取缔 | — | ✓ | ✓ |
| 市场绑定改绑 / 合并 / 拆分、模板编辑、单群覆盖、建官方群、任命自动群 moderator | — | ✓ | ✓ |
| 平台屏蔽词、平台链接白名单 | — | ✓ | ✓ |
| 运营人员增删、改角色、绑定运营账号 | — | — | ✓ |

- 角色名刻意避开群角色（owner / admin / moderator）：「运营的 admin」和「群的 admin」是两回事，同名会让审计与讨论都说不清。
- 梯子是包含关系，v1 不做自定义权限位。
- **职责分离由用例判定，不靠角色**：申诉复核人 ≠ 原处置人（按 `operatorId` 比，同一个人在运营台和运营账号上是同一个 `operatorId`）；权限管理员不能给自己升权。
- 读权限：三个角色都能看举报、证据、上下文与申诉材料（审核员要看才能处置），每次读个人数据记一条访问日志（§7）。

### 6. 运营账号：一人一个、专用、权限现查

- **一人一个专用 Sigla 账号**，单独的钱包，不是本人的交易账号。理由：运营在群里的身份要能追到个人（申诉换人复核要求）；不用个人交易账号，免得持仓徽章、交易员页、私人私信和官方身份混在一起。没有「全体运营共用一个官方账号」。
- 运营账号在 App 里：消息头带服务端下发的运营徽章；不受显示名 / 用户名保护词限制（ADR-0282 §7）；持仓徽章与公开交易表现恒关；私信带官方徽章。
- **权限现查**：Worker 处理运营账号的群内写操作（及领票，ADR-0279 §3）时，按 `userId` 查运营人员目录，得到 `{ operatorId, role, status }`，作为调用方身份传给群 DO；群 DO 按 ADR-0282 §4 的「运营」列放行，并把 `operatorId` 写进治理审计。查询结果在 Worker 边缘缓存 60 秒，所以停用最多 60 秒后生效；被停用时，群 DO 同时按 ADR-0279 §3 的撤权推送降级该账号的在线连接。
- 运营账号的在场权限与运营角色无关：三个角色绑定的运营账号在群内能做的事一样，都是 §1 那一列。平台级动作必须回运营台做。

### 7. 审计与个人数据访问日志

- **每个运营写动作**都把 `Actor = { kind: 'operator', operatorId, via: 'console' | 'persona' }` 交给该动作的权威，由权威在自己的事务里写审计：
  - 群内处置、群标识、取缔、单群覆盖 → 群 DO 治理审计（ADR-0279 §4，保留 1 年）；
  - 社交撤权、平台词表 / 白名单、模板、绑定、运营人员变更 → D1 `ops_audit`（保留 1 年）。
  - 共有字段：谁（`operatorId`）、经哪个面、动作、目标、原因、请求 ID。处置类动作的原因**必填**；运营台按 ADR-0282 §5 的原因类别给下拉，再加自由文本。
- **个人数据访问日志**：打开举报详情（证据快照、前后 5 条上下文）、私信内容、申诉材料，各记一条 `ops_access_log`（谁、看了哪条举报 / 申诉、何时），保留 1 年。只记访问不记内容。
- 审计与访问日志对所有运营角色都只读，包括权限管理员；运营台能按人、按目标查。

### 8. 存量迁移

- **私信审核**：`/api/social/v1/ops/*` 随 ADR-0282 §8 的通用举报用例一起迁到 `/ops/v1/*`，换成本 ADR 的鉴权；`SOCIAL_OPS_TOKEN` secret 与 `bindings.ts` 字段删除；`docs/runbooks/dm-moderation.md` 并入社交审核 runbook，操作步骤改为运营台 + `cloudflared access curl`。不保留新旧两种鉴权并存的过渡期：线上私信审核只有内测运营在用，切换当天一次换完。
- **今后新增的运营接口**（任何 Worker）都用这套：Access 保护、origin 验 JWT、按 `sub` 查运营人员目录。`apps/bot` 的 `COMPUTER_ADMIN_TOKEN` 不在群聊 v1 范围，单独开票迁移。

## Considered Options

- **在 `apps/web` 里加角色可见的内部页**：否决。运营代码进消费者包体，扩大攻击面，「flag 一开就露出」；登录只能是钱包会话，没有 MFA，也做不到 IdP 统一离职。
- **复用 Sigla 钱包账号 + 平台角色登录运营台**：否决，理由同上。钱包会话的强度只给运营账号的群内动作用（§1），平台级动作要 SSO + MFA。
- **第三方后台（Retool / Appsmith）**：否决。要给第三方 SaaS 一把能读私信证据的服务端凭据，个人数据多出一个处理方；第三方传来的「当前用户」我们无法用密码学验证，审计要信任它；举报详情需要渲染消息、卡片、entity，工具里的通用表格做不好。
- **举报进工单系统（Linear / Zendesk）**：否决。证据含私信正文与图片，导出到工单系统等于复制个人数据；处置动作还得回到我们的 API 执行，两处状态要对账。24 小时时限与优先排序在自己的队列里实现成本很低。
- **每人一把个人 Bearer token**：否决。静态长期 secret，没有 MFA，离职要人工吊销，泄露后无法察觉。Access 已经把 SSO、MFA、会话时长、按人吊销都做了。
- **Access service token 给脚本用**：否决。service token 没有人，审计落不到人；`cloudflared access` 能让脚本带个人身份。
- **运营 API 单独开一个 Worker**：否决，见 §2。
- **运营角色沿用群角色名**：否决，见 §5。
- **全体运营共用一个官方账号在群里出场**：否决。审计追不到人，申诉换人复核无从判定。
- **运营账号在 App 里也能做平台级动作**：否决。钱包会话没有 MFA，丢一台手机不应该等于能取缔群、撤销全平台社交权限。
- **运营角色细到权限位**：v1 否决。三级覆盖现有动作，职责分离由用例判定；以后真有需要再在梯子上加。

## Consequences

- **新增可部署壳 `apps/ops`**：`ARCHITECTURE.md` 与根 `CLAUDE.md` 的落点表、架构闸、部署（两个网络各一份静态资源 + Worker route）、CSP 都要加。它是第一个不面向用户的壳，要有自己的 `AGENTS.md`。
- **实现前置（人工）**：建 Cloudflare Zero Trust 组织、接公司 SSO IdP、按两个网络各建一个 Access 应用（含 `/api/ops/v1/*` 路径）、要求 MFA 的策略；把 team 域名与 AUD tag 配进 `apps/server` 的环境变量；DNS 加 `ops` 与 `ops.testnet` 两个主机名。
- `contexts/users` 新增运营人员目录（Ownership 扩一项）与 `/server` 门的「按 `sub` / 按 `userId` 解析运营人员」用例；USER_DB 新表 `operators`、`ops_audit`、`ops_access_log`。
- `contexts/social` 的处置用例统一收 `Actor = member | operator | system`（system = AutoMod 与举报自动待审），审计、申诉换人判定、处置通知都按它取值。
- 群 DO 不存运营人员：运营身份每次由 Worker 现查后传入（ADR-0279 §3 不变）。
- 运营台 v1 的页面范围由 PRD 定：举报队列（按 ADR-0282 §5 优先级与剩余时限排序、认领防重复处理）、申诉队列（自动排除本人处置）、群查询（按群键 / 市场 / 群 ID）与绑定编辑、模板编辑、用户查询与社交撤权、词表与白名单、运营人员管理、审计查询。
- 停用运营人员到运营账号失权最多 60 秒，这是有意的取舍；需要更快就在停用时主动清该 `userId` 的缓存。
