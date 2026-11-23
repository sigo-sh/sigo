---
status: accepted
date: 2026-10-15
supersedes: []
amends:
  - 0058-mobile-external-wallet-reown-appkit-agent-delegation
superseded_by: []
amended_by:
  - 0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived
codified_in: []
---

# 0173. mobile 多账户：已保存账户 + 免认证切换（邮箱与外部钱包混合）

Date: 2026-10-15

## Status

Accepted（实现待启动）。

**部分 superseded by [ADR-0182](0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived.md)**（2026-10-20）：schema v1 读兼容与 `sigla:last-identity` 迁移删除；mobile 账户来源收成 `localSeed` / `importedKey` / `watch`。

Supersede：[ADR-0058](0058-mobile-external-wallet-reown-appkit-agent-delegation.md) §4「单一活跃身份」中「本机只有一个已登录身份、换方式须先登出」与 §7「多账户并存 + 切换：Coming soon」两句。其余（Reown AppKit、本地 agent key、agent 一次批准长期复用）不变。延续 ADR-0013 / ADR-0045 / ADR-0141；不触碰 `contexts/account` CONTEXT 的「单账户上下文」不变量。

## 背景

用户要在 mobile 同时保有多个账户（邮箱 / Apple / Google 的内嵌钱包账户与 MetaMask 等外部钱包账户混合），在账户 sheet 里一点即切，形态见设计稿：切换账户 sheet（当前地址 + 账户列表 + kebab + 添加钱包）、账户详情页（改名 / 地址 / 类型 / 登录方式 / 连接时间 / 最近使用 / 统一账户开关 / 长按删除）、添加钱包 sheet（外部钱包 / Apple / 邮箱）。

可行性 spike：[`docs/spikes/mobile-privy-multi-user/FINDINGS.md`](../spikes/mobile-privy-multi-user/FINDINGS.md)。

两个约束事实：

1. **Privy**（`@privy-io/expo@0.73.1`）有 experimental `sessions.mode: "multi-user"`：按 userId 分存 token、登录追加用户、`switchUser` 免认证切换（实测 1.1–1.4s）、`logout` 只移除当前用户且之后无 active。本 app 是 TEE 托管（`user-controlled-server-wallets-only`），切换不涉及设备端密钥分片。官方文档未收录。
2. **Reown AppKit RN 2.0.5 只有单连接**：每个 namespace 一条 Connection、全局一个 WalletConnect connector / session，无多账户 API；断开即通知钱包并清持久化，再用须重新连接（跳钱包 App）。现代码把「外部钱包在线」作为进入 Ready 的前提（`MobileAccountProvider` / `resolveReadIdentity` / `buildAuthInputs`）。

## 决策

### 1. 领域模型：已保存账户 + 活跃账户 + 账户切换

术语见 `contexts/account/CONTEXT.md`：[已保存账户]、[活跃账户]、[账户切换]、[主钱包离线]。

- **身份键 = master 地址**（不是 Privy userId / 钱包连接）。同一地址无论从哪条路添加都只有一条；添加已存在地址 = 切过去 + 提示，不新增。
- **同一时刻恰一个活跃账户**（或列表空 = 未登录）。「单账户上下文」不变量保持：各 context 不收 `accountAddress`，变的只是「主账户」指针。
- **上限 10 条**。到上限时添加入口置灰并说明。
- 列表实体、去重 / 上限 / 「删除活跃账户后落到最近使用者」规则落 `contexts/account/src/domain/`（React-free，两壳共享，web 以后直接复用）；列表仓储 port 在 `application/`，mobile 适配器在 `apps/mobile/src/platform/auth/`。

### 2. 本地持久化

- 列表元数据（地址、进入方式、Privy userId 或外部钱包名、昵称、加入时间、最近使用时间、是否需重新登录）+ 活跃账户指针落 `expo-sqlite/kv-store`（ADR-0125）。**不含凭据、不含金融数值。**
- 冷启首帧同步读活跃账户：**替换** `lastIdentityStore` 那一处已授权的同步读（ADR-0141 决策 1 / ADR-0125 复核条件），不新增第三处；`sigla:last-identity` 一次性迁入列表后删除。
- 列表不分网络（地址跨网络相同）；agent key 仍按「网络 + master」隔离（不变）。

### 3. 内嵌钱包账户 = Privy multi-user

- 根 provider 改用 `createPrivyClient({ sessions: { mode: "multi-user" } })` 单例 + `client` prop。
- Privy SDK 调用收在 mobile 壳的一个适配器后面（加入 / 切换 / 移除 / 列出会话），**不让 experimental API 扩散到屏与 hook**——Privy 改 API 或撤回该能力时只换这一处；兜底降级 = 切换时重新认证。
- **上生产前须取得 Privy 对 multi-user 的支持确认**（写进实现票 AC）。
- 删除非活跃的内嵌账户：适配器内部「切过去 → logout → 切回原活跃账户」，对上层表现为一个原子命令。
- 切换失败（refresh 被拒，SDK 会清掉该用户本地态）→ 该账户标「需重新登录」，保留条目与元数据，点它走对应登录方式重登。

### 4. 外部钱包账户 = 主钱包离线也可交易

- **[交易就绪] 与 master 在线解耦**：外部钱包账户的会话由「master 地址 + 本机 agent key + 链上授权」组成，master 连接只是**按需能力**。三个现卡点（`MobileAccountProvider` 的 `externalMaster` 依赖连接、`resolveReadIdentity` 的 `loginMethod: "wallet"` 依赖 `isConnected`、`buildAuthInputs` 无 master 即未认证）一律改为从活跃账户取 master 地址。
- master 亲签动作（approveAgent / approveBuilderFee / 提现 / usdSend / spotSend / vault 与 staking 资金动作 / agent 过期续批）在主钱包离线时：拉起 AppKit 连接 → 校验连上的地址 == 该账户 master，不符即断开并报错 → 签名。其余读与 agent 代签的写照常。
- 切走外部钱包账户**不断开** WalletConnect（下次切回仍可能在线）；只有添加另一个外部钱包时，旧连接被新连接取代（AppKit 单连接的事实）。删除外部钱包账户时，若它正是当前连接则断开。

### 5. 账户切换命令

单一应用层命令（`contexts/account` application，mobile 壳注入 Privy / AppKit 适配器），编排：

1. **前置闸**：有在途 TradingWriteAction → 切换入口禁用并说明原因；有本地驱动的 Chase 会话 → 确认「将停止 N 个 Chase 并切换」。所有 sheet 关闭。
2. 作废旧账户 AuthSession（沿用「换 master 时在途连签作废」语义），释放旧账户的用户态 WS 订阅。
3. 切活跃指针（内嵌：`switchUser`；外部：直接用列表里的 master 地址）。
4. 新身份就绪前，账户读屏统一走身份未定的骨架态——**不得出现「新头像 + 旧持仓」帧**。账户态缓存一律以 master 地址为 key（ADR-0083：账户金融态本就不落盘），不靠全局清空。
5. 更新「最近使用」。

清理由该命令统一编排，**禁止各 context 各自监听地址变化自行清理**。

### 6. 添加 / 删除

- 添加 = 登录新身份（邮箱 OTP / Apple / Google / 外部钱包）→ 写入列表 → 切换过去。ADR-0058 §4 的「替换确认框」删除。
- 删除 = 本机遗忘：结束该账户在本机的会话（Privy logout 该用户 / 断开对应外部连接）→ 删本机 agent key → 移出列表 → 若删的是活跃账户，落到最近使用的另一个，列表空则回未登录。**不在链上撤销 agent**（撤销走 API wallet 管理面，SIGLA-1394）。
- 「登出」概念在 mobile 收敛为「从本设备移除此账户」；不提供「全部登出」以外的第二种语义（全部登出 = 逐个移除）。

### 7. UI（照稿，ADR-0061 两轴分治）

- 切换账户 sheet：当前地址可复制 + 账户列表（Blockie / 显示名 / 短地址 / 类型标签 / 活跃勾 / kebab → 详情）+ 添加钱包。
- 账户详情：昵称可改（本机）· 地址复制 · 类型（内嵌 / 外部）· 登录方式（邮箱 / Apple / Google / 外部钱包名，**不露 `reown` 这类技术名**）· 加入时间 · 最近使用 · Account Type 开关（复用现有流程）· 长按删除。`AccountDetailScreen` 文件头「砍 rename / unified-account / Connected·Last used」的旧裁决作废。
- 添加钱包 sheet：外部钱包 / Apple / 邮箱（与现登录面同源，不另写一套）。
- ⚠️ 上两条描述的是旧版 UI：切换 sheet 现只做切换，底部单按钮「添加账户」→ 全屏选类型页（社交登录也是全屏页，不再叠 sheet），见 SIGLA-1518。
- 显示名默认：邮箱账户 = 邮箱，社交登录 = 对应邮箱，外部钱包 = 钱包名；昵称覆盖。
- 全部新文案走 Lingui，17 个 locale。

### 8. 设备偏好不随账户分

收藏、下单确认偏好、滑点、显示单位等仍是**设备偏好**（ADR-0093 已定收藏为设备本地），不按账户分。只有昵称与时间戳跟账户走。

## 明确不做

- 多账户同时在线 / 后台给非活跃账户收推送 / 跨账户对比与汇总。
- 只读观察地址（watch-only）。
- web 壳的多账户（领域层已备，壳另开 PRD）。
- 跨设备同步账户列表（无第一方用户会话，ADR-0093）。

## Consequences

- `contexts/account` 新增 SavedAccount 实体 + 列表规则 + 切换命令；AuthSession 的外部钱包腿从「连接在线」改为「活跃账户 + agent」，web 的登录意图路径不受影响（只消费 domain，不改 web 壳）。
- mobile：`lastIdentityStore` 退役并迁移；`WalletSwitchSheet` / `AccountDetailScreen` / 登录面重做；ADR-0058 §4 确认框删除。
- 签名活路径变化（外部钱包离线态下的 master 签名重连校验、内嵌账户切换后的签名）→ testnet QA 两种账户各跑一遍方可上生产。
- 风险：Privy multi-user 为 experimental；以适配器隔离 + 上线前厂商确认对冲。

## 落地补记（账户详情照稿，SIGLA-1439）

决策 7 的「账户详情」在落地时有三处偏离字面，理由都是可发现性与 HL 协议事实：

1. **删除入口 = 点按 + 居中确认框，不做长按**。长按是隐藏手势：读屏用户和不知道它存在的用户都找不到，而删除本就由确认框挡误触，再加长按是两道闸叠加。入口沿用 SIGLA-1438 的「Remove from this device」按钮。
2. **「Account Type 开关」= 一行 Account mode，点开现有 `AccountTypeSheet`**，不是二值开关。HL 有 Unified / Portfolio Margin / Manual 三种模式，开关表达不了。复用 Preferences 同一个 sheet 与同一条 `userSetAbstraction` 流程；这一行只对活跃账户显示，因为切模式要该账户的 master 亲签。
3. **时间行文案 = Added / Last used**（稿上写的是 Connected）。内嵌钱包账户没有「连接」这一步，Added 对两类账户都成立。外部钱包账户的钱包名未知时，Sign-in method 行省略，不回落成连接层的技术名，也不重复 Type 行已经写明的「External wallet」。

昵称只在本机生效（`renameSavedAccount`，按 code point 截到 32 个字符，清空后回落默认显示名）。账户详情的身份块和切换账户 sheet 的列表读同一份元数据。Portfolio / Home 头部按稿只显示短地址，不显示昵称。
