---
status: accepted
date: 2026-10-22
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0196-web-desktop-login-external-wallet-and-sigla-app-pairing
  - 0249-user-session-access-token-rotating-refresh-token-and-per-client-lifetime
  - 0362-mobile-account-creation-confirms-sign-in-in-one-native-confirmation
codified_in: []
---

# 0189. Mobile 基础用户体系：稳定用户身份、钱包证明与公开社交资料

Date: 2026-10-22

## Status

Accepted（用户体系设计会话逐轮确认）。后端已实现并完成本地验收；2026-10-24 testnet 部署并完成真实登录闭环验收（SIGLA-1629）；同日 iOS 原生受限 SIWE 签名经内部自检面与 testnet 后端兑换闭环（SIGLA-1630）。mainnet 部署、Android 原生登录与正式登录页面 / 会话存储尚未完成。

> **2026-10-27 实码核查与补充决定**：Mobile 个人资料登录、用户名、昵称头像与安全会话存储已有接线，Bot 和推送复用同一用户会话；[设备整体验收 SIGLA-1634](https://linear.app/forsigner/issue/SIGLA-1634) 仍待完成，Android / mainnet 用户入口仍关闭。上段“正式页面 / 会话存储尚未完成”是较早进度。[ADR-0195](./0195-mobile-user-favorites-offline-sync-and-item-level-merge.md) 增加 Mobile 用户收藏同步，[ADR-0196](./0196-mobile-installation-scoped-login-device-management.md) 扩展登录设备管理；这两项新能力尚未实现。

本文按 [ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md) 预留的真实用户数据需求出口，部分 supersede 其 Decision 1：为个人资料与关注关系建立第一方用户会话。收藏本地化、Builder/Relayer 限域和发布解耦继续有效。

[ADR-0096](./0096-strategy-studio-identity-master-address-siwe.md) 的 Strategy Studio owner 与会话约定保持原范围；本决策不迁移其 owner、不扩散其 JWT，也不更改 Web 登录。

> **2026-10-26 修订**：[ADR-0196](./0196-web-desktop-login-external-wallet-and-sigla-app-pairing.md) 部分 supersede「不更改 Web 登录」——Web / 桌面按设备签发 users 会话并带 `client`；[ADR-0197](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md) 按 `client` 分级 Bot 能力。

> **2026-11-03 修订（SIGLA-1922）**：[ADR-0235](./0235-social-storage-and-channel-sync.md) 将社交图的领域归属迁至 social / SOCIAL_DB，并允许通过 deactivated_at 墓碑注销用户。USER_DB 只管身份、会话、设备、资料与偏好；旧关注表暂留，迁移切换与删表归 SIGLA-1927，跨存储注销归 SIGLA-1925。本文原有关注归属与不支持注销的条款按该决策修订。

> **2026-11-06 修订（SIGLA-2062 / SIGLA-2063）**：[ADR-0249](./0249-user-session-access-token-rotating-refresh-token-and-per-client-lifetime.md) 定下 §2「具体会话凭据格式和寿命」：会话凭据改为 1 小时 access token + 轮换式 refresh token（只存 hash、重用即撤销整条会话），mobile 闲置 90 天过期、不设绝对上限。§2 的 statement 原文 `Sign in to Sigla for up to 30 days. No trading or fund access.` 改为 `Sign in to Sigla. No trading or fund access.`（SIGLA-2064 落地，旧原文不保留兼容）；「新增模块不必改原生签名策略」的理由不变，并扩展为「调整寿命策略也不必改」。

## Context

Mobile 内置钱包解决密钥与签名，个人资料和关注关系则需要独立、跨设备的产品身份。直接用可修改的用户名关联业务会使改名影响关系；把所有未来能力预建进用户体系则会扩大首版范围。

首版选择一地址一用户，以固定用户 ID 承载关系；只建设已经明确需要的认证、资料与关注能力。产品消费端为 Mobile，本次负责后端实现与接口交付，客户端接线由同事负责。

## Decision

### 1. 用户身份与钱包控制权分别表达

- 每个用户有独立、不变的 `user_id`；资料、关注以及将来新增模块的归属引用该 ID。
- 首版一个钱包地址对应一个用户，地址不可换绑，不做多钱包合并或人工身份恢复。同一地址在另一设备完成控制权证明后，进入同一用户身份。
- 不因地址来自同一助记词或同一设备而自动合并身份。
- 观察地址不构成钱包控制权证明；移除本机钱包也不等于删除后端用户。
- 用户会话与 account context 的交易 `AuthSession`、Agent Wallet 签名权限是不同概念。业务登录不授权交易、转账或 builder fee。
- Mobile 用户登录使用当前账户的 master EOA；原生确认必须核对消息地址与签名 key，拒绝使用交易 agent。导入私钥账户同样适用，观察账户不能建立用户会话。后端验证地址控制权，不推断客户端的账户角色。

### 2. 钱包登录只用于建立受限的业务会话

- 后端生成有明确用途和服务标识、短期有效、一次性使用的登录挑战，验签后创建或读取用户并签发会话。
- 登录挑战必须原子消费，重放与并发重复提交不能产生多次有效兑换。
- 会话可过期、可撤销；私钥和助记词不进入后端。具体会话凭据格式和寿命由接口实现设计确定。
- 会话是 Sigla 的唯一用户身份凭据，不只服务资料与关注：后续模块（首个是 Bot，SIGLA-1617）引用同一会话，归属记 `owner = user_id`，不另做 JWT 或第二次 SIWE。为此签名 statement 与具体功能无关（`Sign in to Sigla for up to 30 days. No trading or fund access.`），新增模块不必改原生签名策略。
- 通知签名不得升格为用户会话：现有通知授权签名不能兑换成通用会话。反方向允许：设备推送登记以用户会话鉴权（SIGLA-1622 落地）。
- 可以先完成钱包登录，再设置用户名；使用社交功能前必须设置用户名。

### 3. 用户名、公开昵称与本机备注分开

- `username` 是唯一公开名称；`display_name` 是允许重复的公开昵称。两者都不等于本机账户备注。
- 用户名每 14 天可修改一次；改名不改变 `user_id` 或关注关系。
- 旧用户名自改名时起保留 30 天，期间其他用户不能认领，到期后释放。14 天改名间隔与 30 天旧名保留是两个独立时钟。
- 当前名与尚未释放的旧名共享同一个唯一命名空间；并发认领或改名不能绕过占用与冷却规则。
- 首版使用默认或预设头像，不提供图片上传。

### 4. 公开资料与本人资料有明确边界

- 公开资料包含用户名、昵称、头像和公开关注关系；登录钱包地址只在本人接口返回。
- 公开响应显式选择字段，不直接序列化持久化用户记录，避免后续新增私有字段时泄漏。
- 关注是单向关系，使用双方用户 ID 定位；不能自关注，重复关注不重复计数，取消关注可重复执行。
- 关系列表有分页与数量上限；写入主体从已验证会话获取，不接受客户端指定另一个发起用户。

### 5. 扩展通过数据归属和接口边界完成

- 保持认证、资料、关系三块职责清楚，部署沿用现有后端。业务不变量与 HTTP/运行时适配遵守仓库既有落点规则，不为本功能放宽架构闸。
- 后续邀请、AI、聊天各自拥有数据与接口，只引用稳定的用户身份，不把它们的状态塞进用户表的通用扩展字段。
- 首版不预建多钱包绑定、AI 用户类型、推荐码、奖励账本、通用权限平台、插件系统或内部事件总线。
- 本后端拥有非金融用户资料与关系；不拥有订单、仓位、资产等金融权威状态。

## 后端交付边界

交付面为登录挑战与会话、本人资料、用户名查询与设置、公开用户查询、关注/取消关注与分页列表。接口契约应包括认证流程、公开/私有字段、错误码、重试语义、分页和请求响应示例；这些是后续 OpenAPI 的验收内容，不代表本文已经提供可调用接口。

2026-10-22 技术设计稿已整理为 [后端架构与对接说明](../api/user-foundation/README.md)、[OpenAPI 3.1](../api/user-foundation/openapi.yaml) 和 [数据库 DDL](../api/user-foundation/schema.sql)。技术约束已在后端实现及本地测试中落实；远端部署、Mobile 接线与真机 QA 尚未完成。

后端验收至少覆盖：同地址并发登录不重复创建用户、挑战重放、过期与撤销会话、用户名并发争用、14/30 天边界、重复关注与取消、越权写入、公开响应不含钱包地址。

## 已知对接约束

- iOS 原生金库已有受限 SIWE 登录步骤（SIGLA-1630）：批签步骤 `siweLogin` 只放行构建环境（`Info.plist` `SiglaUserAuthEnvironment`，config plugin 按构建期 HL 网络写入）的规范登录原文，逐字节重建比对后签 EIP-191 digest，经原生确认面 + user presence；不是通用 `personal_sign`。`KeyVault` port 与 `vaultMasterWallet` 仍无登录签名入口，正式接线归后续票。Android 未开放（原生按未知步骤拒）。
- 后端用户会话已实现；testnet 用户数据存储已绑定独立库并完成迁移（SIGLA-1629），mainnet 尚未绑定，不借用通知授权表。
- 用户会话与钱包恢复不同：本设计不承诺丢失全部密钥及恢复方式后仍能找回该用户身份。

## Rejected Alternatives

- **钱包地址作为所有新业务的通用外键**：将登录凭据与产品身份永久耦合；独立用户 ID 不增加多钱包功能，却能隔离这两种含义。
- **用户名作为业务外键或长期链接的唯一身份依据**：用户名可改且旧名会释放，不能保证持续指向同一用户。
- **为未来功能预建统一 Agent/权限/插件平台**：首版没有这些能力的真实权限规则，预建会把未决产品选择固化进基础模型。
- **把社交身份并入现有交易 AuthSession**：业务会话、公开身份与交易签名能力的生命周期和权限不同。

研究与逐轮决策记录见 [.scratch/2026-10-21-mobile-user-system/FINDINGS.md](../../.scratch/2026-10-21-mobile-user-system/FINDINGS.md)。
