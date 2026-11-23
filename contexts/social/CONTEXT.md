# Social Context

社交图、群组与频道消息的领域边界（ADR-0235，SIGLA-1922）。当前交付 schema、domain 契约、频道同步协议与会话连接器（ADR-0237，SIGLA-1929），以及私信的纯文本收发全链路（ADR-0252，SIGLA-2134：availability / open、会话 DO 收发 + outbox、收件箱 DO 投影、两条 WS、web 入口）。

## Ownership

拥有：关注、屏蔽、社交计数、社交设置（私信策略 / 群邀请策略 / 已读回执 / 推送预览）、群组、成员与角色、封禁、邀请与审批、频道目录、频道成员与未读游标、消息、附件、表情、提及、置顶、活动通知、举报与治理审计。

不拥有：钱包与交易权限、金融状态、用户身份 / 会话 / 公开资料 / 偏好（交易表现与可发现开关仍在 USER_DB）、Bot 的线程与 Run、策略的私有脚本和执行账本。SOCIAL_DB 是非金融产品数据的权威；分享的仓位 / 订单卡片不能代替 HL 状态。

## Language

**关注（Follow）**：两个已命名且未注销用户之间的单向关系；不能关注自己，任一方向屏蔽均阻止关注。
现状（SIGLA-1933）：关注图只在 SOCIAL_DB `user_follows`，经 `@sigla/social/server` 的 `followState` / `listFollowPage` + `createD1FollowRepository`；写边与双方 `user_social_counters` ±1 同一 batch（条件写：边不存在且无屏蔽，`user_follows_not_blocked` 触发器兜底）。双方身份预检与关注列表对端资料经 users 门（`requireFollowParticipants` / `findFollowListUsers`）。私信 following 策略与群邀请 following 策略读同一张表。HTTP 契约仍挂在用户 API（`/me/following/:userId`、`/users/:id/followers|following`），客户端入口是 `@sigla/users` 的 `useUserFollowing` / `usePublicUserFollows`；SOCIAL_DB 未绑定的网络关注路由 503、资料计数为 0。

**关注列表（Following）/ 粉丝列表（Followers）**：某个用户主动关注的人 / 主动关注该用户的人，各自按关注时间倒序 keyset 分页；未命名或已注销的对端不出现。

**屏蔽（Block）**：用户拒绝另一用户的社交互动；同库 batch 删除双向关注、扣计数并对屏蔽者隐藏私信。拉群 / 可见性执行点由后续用例落实。
现状（SIGLA-2088 / 2141 / 1933）：屏蔽记录写 SOCIAL_DB `user_blocks`，经 `@sigla/social/server` 的 `blockState`；屏蔽写入、两人之间双向关注的删除与计数回退在同一 batch（`createD1BlockRepository.add`），屏蔽恒幂等。关注创建前经 `isBlockedEitherWay` 判断，被拦时对任一方都只返回通用 `FOLLOW_UNAVAILABLE`；被屏蔽方读屏蔽状态恒为未屏蔽。屏蔽提交后联动私信（SIGLA-2141）：会话 DO 按成员方向记 `blocked_at` 并断开被屏蔽方的在线连接、屏蔽者那一侧的收件箱行隐藏；解除只清本方向，不补送屏蔽期间被拒的消息。客户端入口 `@sigla/users` 的 `useUserBlock`。

**群（Group）**：若干成员围绕一个主题的长期空间，下设若干频道，恒有一个默认频道。按三条独立的轴分类：来源、可见性、标识（ADR-0278）。现状（SIGLA-2289 曳光弹）：自建公开群（只有默认频道）的建群 / 加入 / 退出 / 收发 / 补拉已走 ADR-0279 拓扑——`SocialGroup` 群 DO 是写入权威，`SocialGroupFanout` 分片持连接（按在线数伸缩到 1–64 个分片，100 ms / 50 ms 双向合批，只对正在看的频道推全文，SIGLA-2291），SOCIAL_DB 只留 `group_directory` / `group_memberships` 投影；ADR-0235 的群表已删。

**频道（Channel）**：群内一条有名字、长期存在的消息流，只有受众与发言权两个属性。私信不是频道，叫私信会话。私信会话 DO 为 `SocialDirectConversation`（ADR-0281 §7，SIGLA-2287 由 `SocialChannel` 经 `renamed_classes` 改名，不搬数据；DO 内 SQLite 表名仍是 `channel_*`，守只增不改）。

**私信会话（Direct Conversation）**：两个已命名用户之间唯一的一对一频道，不属于任何群；双方都没发过消息时对谁都不可见。双方任一方注销后只读（已有会话保留历史、另一名成员看到「已注销用户」，发送 / 编辑 / 表情被拒；SIGLA-2141）。会话 ID = `dm_` + base32(sha256(lo:hi))（`directConversationIdOf`），同时是 SocialDirectConversation DO 名，也是 SOCIAL_DB `direct_conversations` 的主键；会话 DO 是成员状态 / 已读游标 / 消息的唯一权威。

**收件箱投影（Inbox Projection）**：每用户一个 SocialInbox DO，每会话一行（预览、未读、分区），由会话 DO 经同事务 outbox 投递、按 (会话, version) 幂等；带按用户有序的事件日志（rev），客户端续传，超保留（7 天 / 1000 条）即全量重建。可从会话 DO 重建，不是权威。

**私信策略（DM Policy）**：收件人决定谁能联系自己——everyone（陌生人可发请求）/ following（仅自己关注的人）/ nobody。只在会话首次发言时判定；收紧策略不影响已接受的会话。

**社交设置（Social Settings）**：每用户一行的私信策略、群邀请策略、已读回执、推送预览，以及合规字段（社区规则同意时刻 / 私信封禁时刻）；无行 = 全默认。存 SOCIAL_DB，与关注 / 屏蔽同库读取，私信判定不跨库。

**消息请求（Message Request）**：收件人未关注的发送者开启的私信会话，对收件人处于待接受状态（接受与否按成员各自计，不是会话整体的属性）：发送者在接受前只能发一条纯文本、看不到已读；收件人可接受、删除或屏蔽。收件人显式接受或在会话里回复即视为接受。删除请求只对收件人生效：会话从他的列表里消失，发送者看不到任何变化，仍受一条限制。

**请求门槛与额度（Request Gate & Quota）**：发请求须用户名设置满 24 小时，或该 HL 账户有过成交（HL info 为权威）；每人每天最多 20 个新请求，注册未满 7 天降为 5 个。门槛与额度都在服务端判定（available 判定不变），超额回 `DM_REQUEST_GATE` / `DM_REQUEST_LIMIT`，客户端据此说明下一步。只对新请求生效：已有会话不重判、不扣额度。额度记在发送者自己的 SocialInbox DO `daily_counters`（UTC 日）。

**可能是垃圾（Probably Spam）**：待接受请求的第二格。被 3 个及以上用户举报、请求正文带外链、或发送者是新账户（注册未满 7 天）之一命中即进；`request_signal` 记下是哪一条依据，接受后回到 primary。每收件人最多保留 500 条待处理，超出把最旧的折进垃圾格（不丢行，不占请求名额）。

**请求卡信誉（Request Reputation）**：请求条上给收件人的判断依据——账户年龄（公开资料的加入时间）、近 30 日成交量、账户价值档位（只给档位，不给金额）、以及上述垃圾信号。交易数据按地址直读 HL（与交易员页同一读模型），对方关闭「公开交易表现」时不展示、也不读链上地址。

**收件箱 / 请求箱（Inbox / Requests）**：用户会话列表的两个分区。已接受的私信、群频道与 Bot 线程进收件箱；待接受的消息请求只进请求箱（其中「可能是垃圾」再单列一格），不推送、不计入未读角标。

**已读回执（Read Receipt）**：对方读到哪一条的可见信号；对等——自己关掉后也看不到别人的已读。

**清空记录（Clear History）**：只对自己隐藏某会话此前的全部消息，对方不受影响；会话有新消息时重新出现在列表。

**消息（Message）**：真人 user_id 发送的 text / card / system 行。message_id 为 ULID 幂等键，seq 为不可变插入序，version 为最后变更版本。Bot 输出通过 card 分享。

**分享卡片（Card）**：正文中的外部对象快照与引用；strategy 的引用必须是已发布快照 ID，不能进入任何私有 StrategyOwner DO。

**社区规则同意（Community Rules Consent）**：首次使用私信前的一次性同意（App Store 1.2），记在 `social_settings.community_terms_accepted_at` + `community_terms_version`（ADR-0282 §8：覆盖私信与群聊，带规则版本；SIGLA-2287 前的私信规则同意视为 v1）；未同意时 `open` 回 `DM_TERMS_REQUIRED`，availability 不受影响。

**举报证据快照（Report Evidence）**：举报一条私信时冻结的正文 / 卡片 / 附件元数据 + 图片私有副本（`dm-evidence/<reportId>/<position>`）。发送者撤回不删副本；同一举报人对同一条消息唯一，重复提交幂等。

**统一消息视图（Chat Message View）**：social 把 `ChannelMessageView` / `GroupMessageView` 投影成 `@sigla/chat-kernel` 的 `ChatMessageView`（ADR-0365 §2），界面从此看不到 wire 类型；旧的 `DmThreadItem` 已删除。`actionsOf` 的 `report-author` 只给别人的消息——改造前本人消息也显示「Report @self…」，是无意义入口，收口时去掉（SIG-245）。群消息的举报作者项用通用文案 `Report sender…`：投影里没有 author handle，面板标题拿不到 handle 时回退 `this user`；私信侧仍从 peer 资料取 `@handle`（SIG-246）。

**私信撤权（DM Suspension）**：运营对单个用户撤销私信权限，权威在 `social_settings.social_suspended_at`（ADR-0282 §8 扩为社交撤权，可带到期 `social_suspended_until`：审核员 1 / 7 / 30 天，运营主管及以上可无期限，ADR-0283 §5），会话 DO 与群 DO 成员行持镜像（含到期时刻）。到期即自动失效：权威与镜像都按时刻惰性比较（`isSocialSuspended` / `socialSuspensionActive`），不靠作业去清；到期后可重新撤权（换新的起点与期限），撤权中不改期限（要改先解除再撤）。撤权后 availability 恒 `denied`、`open` 403、发送回 `DM_SUSPENDED`，在线连接当场断开；恢复不补发撤权期间被拒的消息。

**同步头（Channel Head）**：version 是插入 / 编辑 / 软删 / 表情 / 置顶共用的变更时钟，reset_version 是使旧副本作废的边界，last_seq 是最后插入序。握手、分页与事务顺序见 ADR-0235。

**活动通知（Social Notification）**：SOCIAL_DB 中面向用户的产品活动条目，90 天保留；设备推送在 NOTIFICATION_DB，二者不是同一生命周期。

**治理审计（Group Audit Event）**：群内单调 seq 的操作事实，保留一年。

### 群聊 v1 领域模型（ADR-0278 / ADR-0280 / ADR-0281，未实现）

**会话（Conversation）**：有自己的序号与已读位置的一条消息流，涵盖群频道、私信会话与 Bot 线程（ADR-0281）。

**收件箱条目（Inbox Entry）**：会话列表里的一行。Bot 线程、私信会话各一行；一个群一行，汇总该用户能看到的全部频道，不是每个频道一行。只有已加入的群进列表（含已归档）；群邀请作为「已邀请」条目进请求分区。
_Avoid_: 把群频道当列表条目、把访客看过的群放进列表

**群的已读位置（Group Read Position）**：成员在某个群频道读到的序号，只前进。是私有事实（群里没有已读回执），权威在本人的收件箱，不在群里；加入时从当时的最新序号开始。私信的已读位置是共享事实（有回执），权威仍在私信会话。

**群头（Group Heads）**：一个群各频道的最新序号与时间、最新一条预览、`@全体` 标记。客户端在列表可见时定时拉取，群不按成员推送；群的未读 = 各可见频道「最新序号 − 我的已读位置」之和。只有 @ 与回复（以及私密群里选了「全部」的人的消息摘要）实时到达收件箱。

**通知级别（Notify Level）**：每个收件箱条目一个——全部 / 仅提及 / 关闭，同时决定推送、列表显示（数字 / 点 / 不显示）与角标；限时静音即到期前按关闭处理。公开群只有仅提及（默认）与关闭；私密群三档；私信与 Bot 线程只有全部与关闭。
_Avoid_: 静音（Muted）作为独立概念

**活动时刻（Activity At）**：列表排序键，「最后一次值得我注意的时刻」。私信与 Bot 线程是最新消息时间；群在通知级别为全部时是最新消息时间，否则是我最后读或发、最后被 @ / 回复、加入时间三者的最晚者。热门群因此不会长期压在私信上面。

**来源（Origin）**：群从哪来——token 自动群（Asset Group，按 base asset 一币一群）、outcome 自动群（Outcome Group，一个 question / 一个 standalone outcome / 一个 recurring 系列一群）、自建群（User Group）。自动群恒公开，不拉人。

**可见性（Visibility）**：公开群（Public Group）可被发现、可直接加入、可被访客预览；私密群（Private Group）只能经邀请链接进，没有访客。

**群标识（Group Badge）**：只由运营设置的标记——官方（Official）、诈骗（Scam）、冒充（Impersonation）；官方与后两者不共存。官方群 = 带官方标识的群，不是一种群类型；自动群由运营托管，也带官方标识。

**Sigla 运营（Sigla Operations）**：自动群与官方群的 owner，是系统身份而不是某个用户。运营人员对全部自动群有平台级管理权，不是各群的成员。

**访客（Viewer）**：正在读公开群但没加入的人（含未登录）。不是成员：不能发言、不能点表情、看不到成员列表、没有已读位置、不计未读、不收推送。

**成员（Member）**：已加入群、能发言的用户，加入前须已设用户名。持有一个角色。

**信任档（Trust Tier）**：用户级的三档——新成员（注册未满 7 天且 HL 无成交）/ 普通 / 可信（HL 有过成交，与私信请求门槛同一判据）。领票与加入时把档位连同计算时刻快照进成员行，24 小时有效；发送路径只读快照，读不到 HL 按无成交（fail closed）。新成员档受入群冷静期、更低令牌桶与「不能发图」约束（ADR-0282 §3，SIGLA-2302）。

**发送规则（Send Rule）**：群 DO 落库前的确定性判定（ADR-0282 §2）：资格 → 入群冷静期 10 分钟 → 每人每群令牌桶 5 条 / 10 秒（新成员 1 条 / 10 秒）→ 频道慢速模式 → 60 秒重复正文 → 密钥强证据 → 媒体档。命中不落库不广播，只回拒绝码、剩余秒数与本地化原因；staff 豁免冷静期 / 限速 / 慢速 / 重复，密钥对所有人无豁免。阈值是自动群模板与自建群默认配置的字段。

**AutoMod**：同一人 1 分钟内被发送规则拒绝 ≥ 5 次，系统身份自动禁言 10 分钟（成员行 `timed_out_until`）；到期前发言回 `TIMED_OUT` 并带剩余秒数。

**角色（Role）**：固定四级 owner > admin > moderator > member，高一级才能处置低一级。moderator 管内容（删消息、禁言、慢速、举报、审批申请），admin 再管结构与人（频道、封禁、任免 moderator、群资料、邀请链接），owner 再管 admin、转让与解散。自建群恰好一个用户 owner；自动群与官方群的 owner 是 Sigla 运营，用户最高只能当 moderator。

**受众（Audience）**：频道给谁看——全体成员（公开群还含访客），或仅 moderator 及以上（Staff）。

**发言权（Post Policy）**：频道谁能发——所有成员，或仅 moderator 及以上；后者即公告频道。

**默认频道（Default Channel）**：每群恰好一个，不可删除，受众恒为全体成员。

**邀请链接（Invite Link）**：进私密群的唯一入口，可设过期与次数，admin 可撤销。

**入群申请（Join Request）**：私密群开启「需要审批」时，经邀请链接产生、等 moderator 及以上处理的申请。公开群没有审批。

**群邀请（Group Invitation）**：成员邀请指定用户入群，对方接受才入群，受对方的群邀请策略约束。自动群没有群邀请。

**移出 / 封禁 / 禁言（Remove / Ban / Timeout）**：群级处置三档。移出可再加入；封禁不能再加入，登录态下打不开该群的群页（市场页的嵌入预览不拦，ADR-0284）；禁言到期前只能读。

**归档（Archived Group）**：只读、退出发现与搜索的群，成员仍能读历史。自建群由 owner 解散而归档，30 天后删除；owner 须先转让才能退群。自动群没有解散，在市场下架或结算后归档，保留 1 年后删除（ADR-0280）。

**群键（Group Key）**：自动群的业务身份，如 `asset:BTC`、`outcome:question:<id>`、`outcome:recurring:<class>:<underlying>:<period>`。一个群键至多对应一个活着的群；群本身另有与 HL 无关的群 ID。

**锚（Anchor）**：validator 主 dex 的 perp 币。只有锚能定义 crypto 资产的群键；与锚同名的 spot 或 HIP-3 资产不会自动并进锚的群，除非官方显示名表或运营确认是同一资产。

**市场绑定（Market Binding）**：一个可交易市场归哪个群键。群落地时解析一次后固定，之后 HL 数据变化不会改它，只有运营能改绑、拆分、合并。合并 = 把绑定改指另一群并归档原群，不搬历史。

**虚群（Virtual Group）**：有资格（在 Sigla 交易页可交易）但还没人加入过的自动群，只是一个按群键现算的空预览，不占存储。

**落地（Materialize）**：虚群第一次被加入（或被运营管理）时成为真实的群，按自动群模板建出默认频道。

**赛后期（Post-settlement Window）**：outcome 群在市场结算后仍可发言的 7 天，之后归档。

**自动群模板（Auto Group Template）**：运营维护的一份自动群默认配置（默认频道、staff 频道、群规、默认审核规则）。群引用模板而非复制；运营可在单群覆盖某一项，覆盖项不再跟随模板。

**人数上限（Member Cap）**：自建群 5000；自动群与官方群没有产品上限。

**话题（Topic）**：群内话题帖的扩展位，v1 不启用。不叫 Thread，以免和 Bot 线程混淆。

**持仓徽章（Position Badge）**：成员名字旁的持仓 / 盈亏标记，显示时从 HL 现读，不属于成员关系；只在本人开启「公开交易表现」时显示；在自动群里只显示该群对应资产的仓位。

### 群聊审核（ADR-0282，未实现）

**发送规则（Send Rule）**：消息落库前由群执行的确定性检查（资格、入群冷静期、频率、慢速、重复、密钥、链接、地址、提及、屏蔽词、媒体）。命中即拒，发送者当场看到原因；不做影子封禁。

**信任档（Trust Tier）**：用户级的发言放权档位——新成员（New，注册未满 7 天且 HL 无成交）、普通（Standard）、可信（Verified Trader，HL 有过成交）。与群内角色正交。

**社交身份（Social Standing）**：Worker 侧对「这个人在社交面上是谁」的唯一判据（SIG-23）：注册时刻、用户名取得时刻、社交撤权、社区规则同意、官方账号、在职运营人员 ID，外加按需另查的 HL 成交事实。HL 成交是三值事实——有 / 无 / 未知（读失败或未配置）；「未知」不是「无」。放权门槛（群成员快照、私信请求门槛）把未知按无成交算（fail closed，ADR-0282 §3 / ADR-0252 §4），运营台如实显示未知。只在建群 / 加入 / 领票 / 发请求 / 运营查人 / 拼群视图时读，群 DO 发送路径永不现查（读成员行快照）。
_Avoid_: 把官方账号（`badge = official`，展示与保护词豁免）与运营人员 ID（运营人员目录现查，权限）混成一个「是不是运营」布尔

**入群冷静期（Join Cooldown）**：公开群里入群后不能发言的一段时间；可信成员不受限。

**慢速模式（Slow Mode）**：频道级的每人两条消息最小间隔，staff 不受限。

**防突袭（Raid Mode）**：群级开关，开启期间新加入的成员不能发言；加入人数暴涨时自动开启。

**链接白名单（Link Allowlist）**：普通成员能发的外链域名，平台一份、群一份（群只能追加）。只有服务端认定的链接才可点。

**屏蔽词（Blocked Term）**：平台与群各一份的拒发词表；群词表只收字面词与通配，不收正则。

**AutoMod**：执行自动处置（多次被拒后自动禁言、举报自动待审）的系统身份，动作照常写治理审计。

**审核状态（Moderation State）**：消息对他人的可见性——正常（Visible）、待审（Held，对他人折叠、作者可见）、已删除（Removed）。

**举报（Report）**：用户对一条消息、一个用户或一个群的投诉，冻结证据快照；所有举报进同一个运营队列，自建群的 staff 也能处理本群的。

**申诉（Appeal）**：被处置者对一次处置的复核请求，每次处置限一次。自建群 staff 的处置由该群 admin 复核；其余由运营复核，且不能是原处置人。

**取缔（Takedown）**：运营让一个自建群立即只读并退出发现，30 天后删除；运营不接管自建群的角色与设置。

**社交撤权（Social Suspension）**：运营对单个用户的平台级处置，取代私信撤权：私信与所有群都只能读。

**社区规则同意（Community Terms）**：首次在私信或群里生成内容前必须同意的规则，带版本，取代私信规则同意。

### 运营工具（ADR-0283，未实现）

**运营台（Ops Console）**：运营人员做一切平台级动作的地方（举报与申诉队列、社交撤权、群标识、取缔、市场绑定、模板、平台词表与白名单）。消费者 App 里没有这些入口。

**运营账号（Operator Persona）**：绑定到一位运营人员的专用 Sigla 账号，在群和私信里带运营徽章出场，只能做群内的内容处置。不是本人的交易账号，也没有全体共用的官方账号。
_Avoid_: 官方账号、客服号

**处置者（Actor）**：一次处置是谁做的——群成员（按群角色）、运营人员（经运营台或运营账号）或系统（AutoMod、举报自动待审）。审计、处置通知与「申诉不能由原处置人复核」都按处置者判定；运营人员按人认，不按所用的面认。

### 公开群的发现（ADR-0284，未实现）

**嵌入群预览（Market Group Preview）**：单个市场页面（web 交易页市场区的 Chat 页签、mobile 交易屏与 outcome 详情屏的群卡）上的只读群摘要：群名、标识、成员与在线数、默认频道最新 3 条。按市场查绑定得到群，对所有人返回同一份、边缘缓存，只在可见时 10 秒一拉；成员态由客户端用自己的收件箱条目合成，封禁不在这里拦。虚群只显示一行「还没有人 · 加入」。
_Avoid_: 在列表行里显示群信息、让预览按人返回

**群目录（Group Directory）**：发现公开群的页面，分「我的市场」（自选与持仓对应的自动群，含虚群）、官方、热门市场、社区四区；按近 24 小时消息数排，不按成员数。社区区只收成员 ≥ 10、建群满 24 小时、无标识的自建群；带诈骗 / 冒充标识或已归档的群不进目录也不进搜索。

**群搜索（Group Search）**：统一搜索里 Markets、Traders 之后的 Groups 分组，按群名与自动群绑定的市场符号前缀匹配，只含已落地的公开群；虚群靠市场页的嵌入预览被发现。

## Published Language

- `@sigla/social`：封闭枚举 / ID 类型、ChannelHead、长度上限、分页与保留常量；频道同步协议（`ChannelMessageView` / 两种帧 / `ChannelCursor`）、`ChannelSyncTransport` 端口、`DirectConversationConnector`（`@sigla/conversation-store` 契约的实现）、`channelUnreadRuleFor`、`socialRuntimeSlot` 与 `useSocialConversationSummaries()`；私信线上契约（`dmProtocol`：RPC 帧、收件箱帧、已读回执 / 正在输入临时帧、`InboxEntryView`）、传输端口（`SocialDmClient`）与线上实现 `createSocialDmClient`、`SocialInboxConnector`、`useDmEntry` / `useDirectConversation` / `useDmInbox` / `useSocialSettings`，请求卡档位判定 `accountValueTierOf`，举报原因 `DM_REPORT_REASONS` 与 `useDirectConversation().reportMessage` / `acceptTerms`。平台中立 headless，没有 JSX。
- `@sigla/social/server`：domain 契约 + 私信用例（资格判定 `dmAvailability` / `openDirectConversation`、请求门槛 / 额度 / 垃圾判定 `dmRequestGateSatisfied` / `dmRequestDailyLimit` / `dmRequestSpamSignal` / `consumeDailyQuota`、会话 DO 的 `initDirectConversation` / `sendDirectMessage` / `markDirectRead`、outbox 投递面、收件箱投影 `applyInboxUpdate` / `planInboxSync`、`INBOX_SCHEMA_MIGRATIONS`）+ 频道同步用例（`appendChannelMessage` / `editChannelMessage` / `planChannelSync` / `loadOlderChannelMessages`）+ 社交设置读写（`readSocialSettings` / `updateSocialSettings` / `acceptCommunityTerms` / `writeSocialSuspension`；合规判定 `hasAcceptedCommunityTerms` / `isSocialSuspended`，无行 = 全默认）+ 审核用例（`reportDmMessage` 证据快照、`readDmReportForOps` ±5 上下文、`resolveDmReport`、`setDmSuspension`；`DmReportNotifier` / `DmEvidenceStore` 端口由壳装配）+ CHANNEL_SCHEMA_MIGRATIONS、migrateChannelSchema、readChannelHead、`mediaSweepDue` / `releaseAttachmentsBothCleared` 等纯 SQLite 能力。无 React / zustand（不整体转发 `.` 门）。
- `@sigla/social/server` 的群与身份用例面（SIG-23 起）：路由只做「解析 → 一次用例调用 → 错误码映射」，社交身份（`createSocialStanding`）、群入口与视图、邀请、审核的业务规则住在 `application/`，D1 / DO / HL 经端口注入；壳只装配 adapter。服务对象：`createGroupEntry` / `createGroupViewPresenter` / `createGroupInvites` / `createGroupModeration` / `createGroupManagement`（群资料 / 图标 / 成员 / 频道 / 任免 / 解散）/ `createGroupContent`（历史 / 置顶 / 发言者 / 群图片 / WS 接入）/ `createMarketGroups`（市场自动群）/ `createDispositionRecords`（处置记录与申诉撤销），壳在 `socialServer(c)` 一处装配。新服务拒绝一律用结果联合，HTTP 映射留在壳（SIG-42）。
- `@sigla/social/testing`：`createFakeChannelSync()`——真 schema + 真同步判定 + 假传输的内存假 DO，连接器契约测试跑在它上面；`createFakeDirectConversation()`——私信会话 DO + 双方收件箱 DO 的同款内存假实现（可注入断线 / 发送失败 / 收件箱不可达）。
- public 用户卡片经 `@sigla/users/server` 的 `findPublicUserCards` 取，social 不写 USER_DB SQL。

## Relationships

- **social → users：Conformist**，只取 PublicUserCard；用户身份与注销标记由 users 定义，不重建用户读模型。
- **social ⊥ bot**：消息与 Bot 线程各自拥有；卡片只引用分享产出，Bot 不是发送者。二者只经 `packages/conversation-store` 的契约相遇：各自实现连接器 / 副本端口 / `ConversationSummary`，壳合并排序（ADR-0237）。
- **social → strategy**：仅消费未来已发布快照的 Published Language（SIGLA-1928）；不可访问 StrategyOwner DO。

## Storage

**群聊 v1 存储拓扑（ADR-0279，未实现）**：
- **群 DO**：每群一个，是群内一切写入的权威，包括资料、成员、频道目录、本群全部频道的消息定序与落库、处置、审计。
- **扇出分片**：每个分片持有正在看这个群的 WebSocket，按 1,000 连接一个伸缩，不存任何持久状态。群 DO 每 100 ms 合批推送给分片。
- **已读游标与通知偏好**不进群 DO，**消息也不按成员扇出**；只有 @ 和回复经 outbox 写到被提及者的收件箱。
- **热窗口**：群 DO 只留最近 72 小时或 4 GB 的消息。更早的按**归档段**（每频道每 1,000 序号或每 1 小时一段）永久存到私有 R2，归档后的消息只读。
- **D1 的分工**：群键唯一、市场绑定、自动群模板这类跨群不变量以 D1 为权威；群目录、「我加入的群」、邀请码只是群 DO 经 outbox 写入的投影。
- **访客**：嵌入预览读边缘缓存快照；打开群页后改用只读分片连接，分片满载时降级为轮询。虚群没有群 DO。

SOCIAL_DB 结构与语义见 `docs/data/social-db/social-db.md`。USER_DB 的 avatar 扩展、外链账号、交易表现 / 可发现开关归 users；私信策略与群邀请策略已迁入 SOCIAL_DB `social_settings`（SIGLA-2133），USER_DB 不再有这两列。USER_DB 旧关注表暂留给 SIGLA-1927 contract。

SOCIAL_DB `channels` 自 0003（SIGLA-2134）起不再有 `last_message_*`，私信对用 `dm_user_lo` / `dm_user_hi` 两列唯一；`channel_members` 只留群成员关系。自 0005 / 0006（SIGLA-2287，expand → contract）起私信目录拆到 `direct_conversations`（`conversation_id` / `user_lo` / `user_hi`，一对用户唯一），`channels` 只剩群频道；`social_settings` 的 `dm_terms_accepted_at` / `dm_suspended_at` 改为 `community_terms_accepted_at` + `community_terms_version` / `social_suspended_at` + `social_suspended_until`。`content_reports` 自 0004（SIGLA-2147）起用 `target_message_id` + `evidence_json` 记私信举报与证据快照；同一举报人对同一条消息唯一。

SocialDirectConversation DO 自 schema V8（SIGLA-2147）多两处：`members.suspended_at`（运营撤权镜像）与 `media_sweep_meta`（孤儿图片清扫游标）；私有 R2 原图在撤回 / 双方清空后删除，举报证据副本独立保留。自 schema V10（SIGLA-2345）多 `members.suspended_until`（撤权到期镜像）。SocialGroup DO 自 schema V24（SIGLA-2345）多 `group_members.social_suspended_until` 与 `group_governance_audit.change_json`（运营动作改了什么：挂摘哪个标识 / 任免成什么角色 / 覆盖哪个字段）。群 DO 删除前，保留期作业把「它是谁」与整份群治理审计写进 SOCIAL_DB `group_tombstones`（0017），运营台据此显示已删除群的只读墓碑，审计保留 1 年（ADR-0279 §4）。

每私信会话 SocialDirectConversation DO SQLite 表如下，结构源为 `src/infrastructure/sqlite/schema/schemaV1.ts`，合入 SIGLA-1926 后已登记生成式字典 `docs/data/social-direct-conversation-do/social-direct-conversation-do.md`：

| 表 | 字段与含义 |
| --- | --- |
| schema_migrations | version 主键、applied_at：每次已应用迁移 |
| channel_head | id=1、version、reset_version、last_seq：同步头 |
| messages | seq 主键、message_id 唯一、version、sender_id、kind、body、card_kind / card_ref / card_payload_json、reply_to_seq、created_at / edited_at / deleted_at |
| message_attachments | (seq, position) 主键、kind、object_key、mime、size、width / height；R2 元数据 |
| message_reactions | (seq, user_id, emoji) 主键、created_at |
| message_mentions | (seq, user_id) 主键 |
| channel_pins | seq 主键、pinned_by、pinned_at |
| channel_meta（v2 / v5） | id=1、kind、dm_user_lo / dm_user_hi、blocked_at、created_at、request_spam（v5，请求的垃圾判据 reported / new_account）：会话元数据 |
| members（v2 / v3） | user_id 主键、status（request / accepted）、accepted_at、last_read_seq、read_at、cleared_through_seq、joined_at、read_receipts（v3，SOCIAL_DB 设置的会话内镜像）；游标只前进 |
| fanout_outbox（v2） | outbox_id、recipient_id、version、payload_json（收件人那一行的全量快照）、attempts、next_attempt_at、created_at；(recipient_id, version) 唯一 |

每用户 SocialInbox DO（schema 源 `src/infrastructure/sqlite/inbox/inboxSchemaV1.ts` + v2）：`inbox_entries`（每会话一行投影 + 置顶 / 静音 / 隐藏 + request_signal（v2，垃圾格依据））、`inbox_log`（rev 事件日志）、`inbox_meta`（last_rev / pruned_through_rev）、`daily_counters`（UTC 日的请求额度计数）。

消息永久保留，软删清正文与卡片快照。schema 触发器只能兜底协议的一部分：head 已为该消息版本时的漏 bump 由处理器测试负责。迁移同 transactionSync 写结构和版本行，失败整体回滚；已发布版本只增不改。保留策略、跨 DO / D1 写回与同步契约见 ADR-0235。
