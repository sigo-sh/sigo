# Users Context

Sigla 非金融用户身份、公开资料与隐私偏好。钱包控制权证明产生用户会话；交易授权仍归 account，密钥材料仍归 wallet。

## Ownership

拥有：稳定用户 ID、一钱包一用户映射、公开用户名及保留规则、公开昵称、外链账号与隐私偏好、用户会话生命周期、逐项收藏及同步版本、用户 × 安装的登录设备与连接授权租约、扫码配对、设备会话与手机待签请求的分发状态（ADR-0207）、运营人员目录、运营审计与个人数据访问日志（ADR-0283，SIGLA-2310）、运营账号绑定（SIGLA-2312，未实现）。

不拥有：私钥/助记词、交易权限、订单/资产、钱包恢复、邀请奖励、聊天或自动化任务。

## Language

**用户（User）**：通过钱包控制权证明建立的 Sigla 身份，ID 永久不变。首版一个地址对应一个用户，同地址跨设备仍为同一用户，同一助记词的不同派生地址分别对应用户，不换绑、不合并。

**用户会话（User Session）**：已验证用户访问非金融用户数据的长期凭据，可撤销，不代表交易授权。手机上的用户会话没有固定寿命，只会闲置过期。用户会话失效与交易授权撤销是两个独立的生命周期变化。

**会话断言（Session Assertion）**：server 为一条仍有效的用户会话签发的 60 秒 Ed25519 签名凭证，带所有者、会话 id、会话钱包、签发端与权益快照。客户端拿它调 bot / strategy / execution，这些 Worker 本地验签，不回查 server；只有动钱环节另做实时复验（ADR-0325）。断言不是会话本身：会话可撤销，断言只会过期，它的 TTL 就是撤销在其他 Worker 上生效的最坏延迟。
_Avoid_: session token、JWT 会话、短期会话

**登录设备（Signed-in Device）**：某个 Sigla 用户在某次 App 安装中建立登录的记录；同一安装中其他用户的登录归属分别成立。它不代表物理设备所有权或硬件身份。
_Avoid_: 可信设备、硬件身份、钱包控制权证明

**闲置过期（Idle Expiry）**：用户会话连续 90 天未被使用即失效，需要重新用钱包登录。持续使用的会话不会过期，也没有「最长 N 天必须重新登录」的绝对上限。区别于撤销：撤销是主动结束，闲置过期是被动失效。

**设备会话（Device Session）**：一台设备上的用户会话，带客户端类型（mobile / web / desktop）与设备名，可单独查看、单独登出。每台设备签发自己的会话，不复制别的设备的凭据；Web / 桌面的设备会话只能由手机上的 master 签名产生，会话不能签发会话（ADR-0196 / ADR-0207）。手机上的设备会话即 ADR-0206 的登录设备记录。
_Avoid_: 已连接设备、把手机 token 复制给 Web

**扫码配对（Pairing）**：Web / 桌面向已登录手机申请设备会话的一次性过程，从电脑本机出码开始，到签发设备会话、过期或作废结束。二维码只带配对编号，2 分钟有效、只能用一次。界面上称「扫码登录 / Log in」。
_Avoid_: 关联设备、Link desktop、WalletConnect、数字匹配（已废止）

**运营人员（Operator）**：Sigla 团队里有运营权限的人（ADR-0283）。凭公司 SSO 登录运营台，按人认、不按账号认；可绑定一个运营账号在 App 里出场。停用后不删除，审计仍要能解析出是谁。不是用户：用户是钱包证明的消费者身份，运营人员是团队成员身份。
_Avoid_: 管理员、admin（与群角色撞词）

**运营角色（Operator Role）**：运营人员的固定三级权限——审核员（Reviewer，处置举报与申诉）< 运营主管（Lead，再管群标识、取缔、市场绑定、模板、平台词表）< 权限管理员（Access Admin，再管运营人员）。与群角色是两套，刻意不同名。

**出码（Code Issuance）**：电脑在本机生成 Web 密钥，并由它推出配对编号、画出二维码。出码不经过 server，所以码可能先于登记出现在屏幕上。
_Avoid_: 发码、申请二维码

**登记（Pairing Registration）**：电脑把配对编号连同 Web 密钥交给 server，server 核对编号确实由该密钥推出后才认得这次配对。手机只能推进已登记的配对。
_Avoid_: 注册、创建配对

**手机待签请求（Phone Sign Request）**：Web / 桌面构造、送到手机签名的一个 master 动作（开启交易、提现、转账、续期、撤销设备；`vaultTransfer` 由设备 agent 自签，不在此列）。种类由 Web 按要签的内容推（`phoneSignRequestKindFor`），不由调用点自报。一次性、2 分钟过期、绑定发起它的设备会话，多台手机时先签者胜；server 只中转 payload 与签名，不解析、不判定它会不会被 HL 接受。
_Avoid_: 远程签名、代签、把 master 私钥给 Web

**设备 agent（Device Agent）**：配对电脑自己的 HL named agent，名为 `sigla-<6 位 base32>`，有效期 30 天。每次登录在本机新生成一把，私钥只在本机（Web 存 IndexedDB 并 AES-GCM 包裹），按设备会话存放；未入金登录时要等第一次开启交易才上链。
_Avoid_: sigla-agent、sigla-mobile（那是旧 Web 腿与手机各自的 agent）

**续期（Renewal）**：设备会话到期前 7 天起，Web 换一把新的设备 agent，手机签一次同名 `approveAgent`（`renew` 待签请求）。server 凭这条已签请求把会话延 30 天，并记下新 agent 地址，不重新扫码、不另签 SIWE。

**待撤销设备（Pending Revoke）**：设备会话已经结束、但该设备的 agent 在 HL 链上仍然有效的设备。只有手机能把它清掉。

**未命名用户（Unnamed User）**：已经建立用户身份、尚未取得用户名的用户。其身份和用户会话可以有效存在，但没有可查询的公开资料。

**用户名占用（Username Claim）**：用户对唯一公开名称的当前使用权或改名后的临时保留权，二者共用一个命名空间。

**公开昵称（Display Name）**：用户可不设置、允许重复的公开展示名称，独立于唯一用户名和本机钱包备注。用户已填写的公开昵称不随用户名变更而变更。

**个人主页（Public Profile）**：展示某个 Sigla 用户公开资料、关注关系，以及在其公开交易表现时的钱包地址与交易表现的页面，未登录访客也可浏览。本人看自己的主页时，它同时是切换钱包账户的入口；它仍不是本人资料管理页，也不是钱包账户页。
_Avoid_: 本人资料管理页、钱包账户页

**公开交易表现（Public Trading Stats）**：用户是否让个人主页展示其钱包地址与交易表现的选择。地址与交易表现同进同退：交易表现可由地址公开查得，只公开其一不构成隐私。
_Avoid_: 隐私模式、只公开 PnL

**交易员页（Trader Page）**：任意 Hyperliquid 地址的公开交易表现页面，不要求该地址属于 Sigla 用户。地址属于公开交易表现的用户时，交易员页即其个人主页；属于未公开的用户时，只呈现为匿名地址，不暴露二者的关联。
_Avoid_: 地址主页、陌生人主页、把未注册地址当成用户

**收藏交易员（Watched Trader）**：用户对某个地址的单向追踪，属于逐项收藏，对方不可见。用于没有 Sigla 身份可关注的地址；对 Sigla 用户的公开关系仍是关注。
_Avoid_: 关注地址、订阅地址

**可被发现（Discoverable）**：用户是否出现在搜索结果与推荐里的选择，独立于公开交易表现。关闭后不出现在任何发现面，但持有主页链接或从关注关系进入的人仍可浏览其个人主页。
_Avoid_: 隐身、私密账户、把它当成公开交易表现的一部分

关注 / 关注列表 / 粉丝列表的定义归 social（见 [`contexts/social/CONTEXT.md`](../social/CONTEXT.md)「关注」）。本包只负责关注双方的身份预检（已命名、未注销）、给关注列表对端换公开资料，以及两壳的客户端入口（`useUserFollowing` / `usePublicUserFollows`，走本包的用户 API 与会话）。

## Published Language（`.` 门 headless）

- **会话编排**：`createUserSessionController` + `UserRuntimeProvider` / `useUserSession` / `useUserSessionActions`。壳只订阅快照、调用动作，不接触 token。`login(signal?)` 可随引导失焦／离开取消，迟到的挑战不再拉起签名，已兑换的旧会话尽力撤销、不写回当前身份；恢复与切钱包不自动登录；mobile 新地址加进本机的三个入口（建账户 / 新建助记词 / 导入）建号即登录：建号那一次原生确认签发限地址 / 一次 / 60 s 的登录预授权，壳再经同一个 `login()` 兑换会话，失败安静降级由 Chats 门兜底（ADR-0362）。
- **本人资料读**：`useUserProfile` + `userProfileQueryKey`。queryKey 只含已验证身份（API origin + 规范化钱包 + userId），**不含 token、不含 revision**；资料不落盘。资料带两个隐私开关的当前值（`showTradingStats` / `discoverable`，无行 = 均为开）。
- **本人资料写**：`useUpdateUserProfileMutation` / `useSetUsernameMutation` / `useCheckUsernameAvailability`；成功后只写回**发起时同一身份**的 query。`showTradingStats` 与 `discoverable` 各自独立写 `user_settings`（只更新本次传了的列，互不重置）。
- **交易员搜索读**：`useTraderSearch` + `publicUserQueryKeys.traders`，300ms 防抖、至少 2 个字符；查询串由壳经 `@sigla/unified-search` 解析意图后传入（`@` 已剥掉）。server 侧 `/server` 门提供 `searchUsersByName`（用户名 / 昵称前缀、过滤 `discoverable = 0` / 未命名 / 已注销）、`findIndiscoverableAddresses`（榜单命中的地址再按可被发现过滤，防止从榜单名绕回搜索）与 `getTraderSearchUserByAddress`（地址直达，与地址反查同一套公开交易表现规则）；Leaderboard 合并在 `apps/server`，本包不依赖榜单 context。
- **身份作用域**：`useUserWalletScope` 给壳的页面接线（钱包、`walletEpoch`、会话 `revision`、userId），用于切钱包离开与 A→B→A 作废旧草稿；不暴露凭据。`userProfileIdentityOf` / `sameUserProfileIdentity` 给壳 adapter 在发请求前比对「端口创建时身份」与 controller 的实时身份。
- **错误语义**：`UserApiError` 的 allowlist 分档（401 / 409 / 429 / 网络与 5xx）由壳映射成表单契约，不把服务端原文、token 或完整响应带进 UI / 日志。
- **流程作用域**：`UserFlowScope` / `assertUserFlowScope` 把「API 环境 + 钱包 + userId + 会话 revision + walletEpoch」绑到 queryFn / mutation / actions 的创建 render 上；发 HTTP / 清存储 / 签名前与 await 后都核对。旧 hook 对象在切 B 或 A→B→A 新 revision 后拒绝，缓存写回只用发起时的 scope / identity。

## 缓存生命周期

- 同一次 App 内，**同身份**（同 API 环境 + 钱包 + userId）的本人资料跨 A→B→A 保留，供临时失败时只读展示；query 级 `gcTime` 不按壳默认 5 分钟回收。
- 只有**明确结束**才清该身份资料：显式退出、明确失效（401 / 本地过期）、移除 / 重置钱包。清理按精确 queryKey 执行，不碰其他钱包的资料；本地过期按**被条件删除的那条记录**的身份清（A→B 后绑回 A 过期只清 A，不借「上一个身份」清掉仍有效的 B）。
- 清理不依赖资料页挂载：壳在常驻组件里调 `useUserProfileCacheSync` 订阅会话快照；controller 的 `onSessionCleared` 在**明确结束**时按非 secret 身份回调，覆盖「退出等待本机存储期间已切到别的身份」与「移除非活跃钱包」这类 snapshot 看不到的路径。壳按精确 queryKey 清对应身份。
- 旧异步响应按会话 revision 作废，不能重建已清掉的资料；旧 401 不能清新会话或新身份缓存。
- 普通切钱包不删资料（切回仍可读）；只取消旧 scope 的在途读（`cancelQueries` + `revert` 保留已加载 data），不把 revision 放进 queryKey 累积缓存；临时网络 / 服务错误不删、不当作未注册或登出。

## 社交边界修订（ADR-0235）

社交图归 social / SOCIAL_DB（SIGLA-1933 已迁出，USER_DB 迁移 0009 删旧表）：本包 `/server` 门只留 `requireFollowParticipants` / `requireFollowListOwner` / `findFollowListUsers`；资料的 `followerCount` / `followingCount` 由 `createD1UserRepository` 的 `FollowCountSource` 端口读 SOCIAL_DB 计数（apps/server 接线，库未绑定时为 0）。新增公开卡片 `PublicUserCard` 仅经 `/server` 的 `findPublicUserCards(repo, ids)` 发布，按 ID 批量读取、输入顺序去重、忽略不存在的 ID。已注销用户清空可识别的公开资料，保留 `userId` 与 `deactivated` 标记；未命名用户 `username=null`。批量查询内部每 100 个参数分块。

`users.deactivated_at` 是账号注销墓碑；跨存储注销、会话撤销和用户名保留编排归 SIGLA-1925，本票不开放注销接口；既有资料读取、关注列表对端过滤墓碑，关注前预检双方未注销。头像只存 `avatar_kind` + `avatar_key`；对客户端统一为 `avatar: { kind: "preset", id: "default" } | { kind: "upload", url }`（SIGLA-1935；无 `avatarId`，预设只剩 `default`），由 `userAvatarOf` 从这两列派生，`url` 由 server 按 `MEDIA_PUBLIC_ORIGIN` 拼出。上传 / 移除走 `POST|DELETE /api/user/v1/me/avatar`（`AvatarStore` 端口，R2 在 `apps/server` 装配；魔数校验 JPG/PNG/WebP、≤ 2 MB，key `avatars/<userId>/<随机>.<ext>`；顺序先写对象 → 写库 → 删旧对象）；`AvatarStore.deleteAllFor(userId)` 供 SIGLA-1925 注销编排调用。`user_settings` 无行 = show_trading_stats / discoverable 为 1；私信策略与群邀请策略已交 social（SOCIAL_DB `social_settings`，SIGLA-2133 / ADR-0252）。
