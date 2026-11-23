---
status: accepted
date: 2026-09-22
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0141: 身份可乐观恢复、金融数值不可——Restored Identity 与 Identity Provenance

状态：Accepted（2026-09-22，SIGLA-820 / SIGLA-821）。

补 [ADR-0055](./0055-auth-session-in-account-context-retire-hyperliquid-auth.md) Addendum（2026-07-04）没写的那一段：**身份未定时该渲染什么**。不推翻它的任何条文。

## 背景

ADR-0055 Addendum 已把「连接钱包」CTA 钉死成 `SignedOut` 的专属渲染，并立了硬不变量——**登录后绝不退化成 `SignedOut` 闪「连接钱包」**。web 壳消费 `SessionState`，因此没有这个闪。

mobile 首页不消费 `SessionState`，自己拿 `ReadIdentity` 算了一个二分：`status === "authenticated" ? address : undefined`，再用 `address !== undefined` 分 guest / 已登录。`ReadIdentity` 本有 4 态，这个二分把两种「还不知道」塌进了 guest 分支：

- `loading`——Privy `isReady` 未 true、Reown 会话尚在从本地异步读回；
- `authenticated` 但 embedded 钱包地址未就位（社交登录腿，地址在认证**之后**异步创建，与 0055 Addendum 描述的窗口同源）。

结果：已登录用户每次冷启，净值区先渲染「Connect a wallet to see your balance」+ Connect 按钮，随后换成真实净值。**这是 0055 Addendum 那条不变量在 mobile 的违反，不是缺功能**——Addendum 规定了「确已未认证才显 CTA」，但没规定「身份未定时渲染什么」，mobile 把这个空白填成了 guest。

两层修复：渲染门把「未定」渲染成骨架（不在本 ADR 罩面，属实现票）；本 ADR 裁的是另一半——**让「未定」这个窗口本身基本消失**，即冷启首帧就用本地记录乐观恢复身份。乐观必然带来「判错」的可能，判错的代价要先被定价，才谈得上乐观给到哪一层。

## 决策

### 1. 身份可以乐观恢复

登录成功时把**身份**（address + loginMethod）落一条本地记录；冷启在首帧同步读回，以 `provenance: "restored"` 的已认证身份渲染。

乐观在这里成立，因为**地址就是地址**：它不随时间漂移、不随市场变化，昨天登录的那个地址今天仍然是那个地址。唯一的错法是「这个 session 在服务端已经失效」——而这个错法**会自我纠正**（回水到达即裁决），且纠正成本是**一次原位淡入**。判错的窗口有界、代价有界、且用户看到的错误内容本身（自己的地址）不会误导他对资产的判断。

「回水到达」**按记录所属的腿判**（SIGLA-820 补）：邮箱 / 社交腿的回水是 Privy `isReady`；外部钱包腿的回水是 Reown 会话读回完成（AppKit `initConnectors` 收尾，`useAppKitState().isLoading` 落下）。Privy 先就绪说「未认证」只否定了邮箱腿，不能替外部钱包记录下结论。无记录时不等 Reown——不为 WalletConnect 初始化压住 guest 引导。

### 2. 金融数值不可以乐观恢复——明确否决

净值 / 持仓 / 订单 / 保证金**不缓存、不预渲染**，冷启首帧仍是骨架。

否决理由不是实现难度，是**误导的不对称**：陈旧的数字长得和真实的数字一模一样，用户没有任何线索能把「这是上次的净值」和「这是现在的净值」分开，他会照着它做决策。而乐观身份判错时，用户看到的是自己的地址——不构成对资产状况的错误陈述。少看一瞬骨架的损失，远小于把昨天的余额当成今天余额的损失。

这也是 [ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md) 精神的直接延伸：**`apps/server` 永不是金融状态的权威源**——第一方后端都不配当金融真值来源，本地 SQLite 更不配。金融状态的权威源只有 Hyperliquid L1，客户端直连；任何本地副本都只是「曾经看到过的值」，不是状态。

### 3. 用 provenance 判别字段，不新开 status

`ReadIdentity` 的 `authenticated` 分支增一个判别字段 `provenance: "restored" | "live"`，**不新增第五个 status**。

理由：新 status 会逼**每一个**消费点多写一条分支——而「消费点各自发明分支」正是今天这个 bug 的成因。对绝大多数消费点（拿地址去读净值 / 持仓 / 订单），`restored` 与 `live` **等价**，因为地址就是地址；它们不该被迫知道这个区分。只有一类消费点需要区分，见决策 4，由那一处单点处理。

判别字段挂在 `authenticated` 内部，语义是「这个身份的来源」，不是「身份处于哪个阶段」——阶段会诱使消费点做状态机，来源只诱使需要的人做一次过滤。

### 4. Restored Identity 只喂读路径，绝不喂签名栈

乐观身份**可用于读，不可用于签名**。wallet source 选取与 `AuthSession` 输入合成只吃 `provenance === "live"`——未经回水确认就参与签名腿选取，会出现「按乐观身份选错签名腿」，而签名错腿的代价不是一次淡入。

[ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md) 的「读身份先到、写身份后到」在此获得机器可判的边界：先到的那一段现在有了名字（`restored`），也有了不准越过的线。

### 5. 失效条件

乐观记录的生命周期，四条，**不设 `maxAge`**：

- **登出清**——主动登出当场清除本地记录，下次冷启绝不闪回刚登出的账户；
- **回水否定清**——回水到达且认证不成立 ⇒ 转 `unauthenticated` 并清除记录；
- **脏数据丢弃**——记录非法（手改 / 旧 schema / 非法 address）时静默丢弃、回落到正常回水，绝不因此启动即崩；
- **不设 `maxAge`**——时间不是这条记录的失效条件。「session 还有效吗」这个问题的答案**只有回水说了算**，本地设一个过期时间是在猜一个我们没有权威的事实：猜短了把有效 session 当成登出（回到本 ADR 要修的那个 bug），猜长了也不多错一分钱——因为回水在每次冷启都会跑，而它才是裁决者。记录不是凭据，没有安全意义上的时效需求；它只是「最后一次登录的是谁」这条历史事实。

## 认下的代价

1. **session 已在服务端过期的用户，冷启会先看到自己的地址、随后被淡入换成 guest banner**——判错了，但纠正路径是设计内的（等高淡入、无布局跳变），且这是唯一的判错形态。
2. **多一条持久化状态要跟着 logout / 切账户的路径清干净**——漏清的后果直接可见（闪回旧账户），由失效条件的三条清除规则与实现票的测试覆盖。
3. **`provenance` 字段对所有消费点可见，但只有签名路径该读**——类型层面拦不住误读，靠决策 3 的语义与 review。代价接受，因为替代方案（新 status）的成本是**所有**消费点都被迫多一条分支。

## 罩面外

- `unconfigured`（未配 Privy env 的开发 / CI 环境）**不走乐观**，行为完全不变。
- 持久化 React Query 缓存的 allowlist 纪律（只放公共慢变读）不因本 ADR 松动——决策 2 反而加固它。
- 本地存储仍只走 [ADR-0125](./0125-mobile-storage-layer-expo-sqlite-kv-store-replaces-async-storage.md) 那一个门，不为本特性引入第二个存储层。
- 外部钱包优先于 Privy 的既有判定（[ADR-0058](./0058-mobile-external-wallet-reown-appkit-agent-delegation.md)）不变。
