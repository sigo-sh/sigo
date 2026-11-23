---
status: accepted
date: 2026-11-03
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection
  - 0278-group-chat-domain-model-groups-channels-members-roles
  - 0279-group-chat-storage-topology-group-do-authority-fanout-shards-r2-archive
codified_in: []
---

# 0235. 社交存储分界与每频道消息同步

Date: 2026-11-03

## Status

Accepted（SIGLA-1922，2026-11-02 产品会话及全存储评审 v2）。数据模型票只交付存储、类型与约束，接口和 UI 另行实现。

**部分** superseded by [ADR-0252](./0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection.md)（私信）。

## Context

关注、私信、群组和频道需要统一的社交图与屏蔽判断。身份与资料继续由 users 拥有；消息的强一致变更与增量同步以频道为协调边界。

依据 [ADR-0080](./0080-user-data-d1-foundation-and-worker-runtime.md)、[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md)、[ADR-0189 §5](./0189-mobile-user-foundation-stable-identity-and-social-profile.md)、[ADR-0229](./0229-bot-thread-incremental-sync-protocol-and-shell-neutral-thread-store.md)、[ADR-0232](./0232-product-positioning-personal-trading-agent-chat-first.md)。本决策部分修订 ADR-0189 的关注归属与不可注销约定。

## Decision

1. USER_DB 管身份 / 会话 / 设备 / 资料 / 偏好；SOCIAL_DB 管社交图、群与频道目录、活动通知、举报、审计；每频道一个 SocialChannel DO SQLite 管消息正文。跨库 user_id 无外键。
2. user_follows / user_blocks / user_social_counters 归 social 与 SOCIAL_DB。关注前经 users 门预检双方已命名且未注销；同库条件写与触发器阻止任一方向的屏蔽。屏蔽用例必须同 batch 删除双向关注、扣计数并隐藏屏蔽者的私信。既有 USER_DB 关注表和接口暂留，SIGLA-1927 负责迁移切换后 contract；本票没有把两份图同步成双权威。
3. 建群同 batch 插入群、owner 成员与默认 #general；channels_enabled 决定是否显示频道列表。私信是 group_id 为空的频道，dm_key 为两个 user_id 按字节序排序后用冒号连接。部分唯一索引防并发重建；推荐 ON CONFLICT(dm_key) WHERE dm_key IS NOT NULL DO NOTHING，避免 INSERT OR IGNORE 吞掉 CHECK 错误。
4. sender_id 只认真人 user_id；Bot 输出通过 kind=card 分享，不能作为消息发送者。在线、输入中与 WS 连接不落表。
5. users.deactivated_at 是注销墓碑；PublicUserCard 隐去用户名、昵称、头像与徽章，仅保留 userId 和 deactivated 标记，展示「已注销用户」。用户名保留与停止会话等跨存储编排归 SIGLA-1925；本票不开放注销接口；既有资料读取不返回墓碑用户、关注列表过滤墓碑，旧关注写入同语句检查双方未注销。
6. 用户头像与群图标走 R2 object key，用 avatar_kind / avatar_key 与 icon_kind / icon_key 表达。USER_DB 0006 只 expand、回填 avatar_id，新旧头像字段同一 UPDATE 双写；删旧列归 SIGLA-1927。预设集合归 domain。
7. dm_policy 默认 everyone；没有 user_settings 行等于全默认。消息永久保留，软删清正文与卡片快照；徽章首版运维直写。show_trading_stats 只是开关，不建设跟单或盈亏曲线读模型。
8. 同步采用 ADR-0229 的变更时钟 version 与 head(version, reset_version)；seq 只做插入排序与未读计数，具体协议如下。线程 store 上提归 SIGLA-1929。
9. 会增长的通知种类走 social_notification_kinds 参照表与 FK，新增种类追加 INSERT 迁移；角色、可见性、状态等封闭集合仍用 CHECK。NOTIFICATION_DB 的 social 推送种类由 SIGLA-1924 提供。
10. 新群、频道、消息、通知、举报的 ID 用 kernel newUlid()；既有 user_id 不迁。邀请码是独立的 10 位 Crockford base32 外部代码，不当作业务对象 ULID。
11. 公开资料仅经 @sigla/users/server 的 findPublicUserCards(repo, ids) 批量读取 PublicUserCard。返回按输入顺序去重、忽略不存在的 ID，D1 查询每 100 个参数分块。social 不持 USER_DB binding，不写 USER_DB SQL；grep 测试守界。
12. strategy 卡片的 card_ref 只能指向已发布快照 ID（SIGLA-1928），不可读用户私有 StrategyOwner DO。分享卡片不是金融权威源。
13. group_audit_events 记踢人、封禁、角色修改、删消息、置顶、归档与转让；群内 seq 单调，保留一年。

## 协议契约

- 握手 since { lastMessageId, version }：推送 version 大于 since.version 的消息，包含新增与修改。无副本或 reset_version > since.version 时，返回最近 50 条与 hasOlder；客户端丢弃旧副本。
- loadOlder(beforeSeq, 50) 通过 WS RPC；未读分界是 channel_members.last_read_seq，未读数为 channels.last_message_seq − last_read_seq。
- 每次插入 / 编辑 / 删除 / 表情 / 置顶在同一 transactionSync 内先将 head.version 加一，再把被动消息盖为新 version。插入还要 head.last_seq 加一，并使用该 seq。DO append 成功后写回 D1 channels.last_message_*；写回与同步处理器属后续票，不能声称跨 DO / D1 原子。
- schema 触发器守 seq 与当前 head 一致、身份列不可改、version 不超 head、reset_version 不超 version、消息不可硬删与软删清正文。seq 从 1 起；表情 / 置顶拒绝 UPDATE，替换必须通过受版本守护的 DELETE / INSERT。消息已处于当前 head 版本时，漏 bump 无法仅靠库约束识别，后续处理器必须以行为测试覆盖。
- 群至少一个 owner、owner_id 与 owner 成员一致、恰好一个默认频道由建群 / 转让用例的 batch 保证；库的部分唯一索引只保证至多一个。加群为所有 public 频道插 channel_members；新建 public 频道为全体成员分批补行，private 与 dm 按加入插行。群上限 5000 由 domain 常量规定。

## 保留与清理

| 数据 | 策略 |
| --- | --- |
| 消息 | 永久保留行；软删清 body / card_payload_json |
| 私信隐藏 | hidden_at 标记，不删除会话 |
| 解散群成员 | archived_at 后 30 天 |
| 失效邀请码 | 过期 / 撤销 7 天后 |
| 已决加群申请 | decided_at 后 30 天 |
| 活动通知 | created_at 后 90 天 |
| 已处理举报 | resolved_at 后 1 年 |
| 治理审计 | at 后 1 年 |

cron 清理、计数每日对账、R2 上传 / 清理、徽章脚本均属后续实现，不随 schema 自动发生。

## Consequences

- 多表写沿用 D1 db.batch，时间采用服务端 ISO TEXT；不做 JSON 查询。DO schema 每版本是 TS 字符串数组，只追加新版本，apps/server 的 doMigrations.snapshot 闸守已提交 SQL 与各环境 DO class migrations。
- local 注册 SOCIAL_DB；远端 D1 必须由大佬手动创建并填写 database_id。部署配置只保留 TODO 注释段，不自动创建资源。SocialChannel 注册到 local / testnet / mainnet，但无产品消息入口。
- 领域拥有者是 contexts/social；apps/server 只装配 DO、bindings 与健康检查。两壳的 . 门仅发布纯 domain 类型与常量，服务端 schema 经 /server 门。
- 本票交付 USER_DB / SOCIAL_DB 数据字典。合入 SIGLA-1926 后同步登记并生成 SocialChannel DO 字典，结构与迁移数组同源；存储登记闸同时覆盖远端配置与 local 配置。
