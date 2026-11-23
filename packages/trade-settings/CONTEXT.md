# Trade Settings

交易与展示偏好的横向模块（`@sigla/trade-settings`）。它持有「用户想怎么看」这一类选择的单一 store 与其 schema，两壳共享（`.` 门平台中立，`./web` 门放 JSX 与 DOM 副作用，ADR-0049 carve-out）。它**不持有任何金融状态**，也不是任何市场 / 账户事实的权威源——偏好只改变呈现，不改变数字。

storage adapter 由各壳注入（mobile `expo-sqlite/kv-store`、web `localStorage`），本包不认识具体平台。

## Language

**Color Preference（配色档）**:
涨跌语义色的整组色相选择，取值 `classic` / `brand` / `colorblind`（ADR-0139）。它是**持久化标识符，不是展示名**——用户在 UI 上看到的是设计稿的人话标题与描述（"Classic" / "Standard market green and red"），映射发生在 UI 层。每档是一对冷暖有序色，不是「涨色 + 跌色」：哪一端当涨由 [[Up Tone]] 另行决定。
_Avoid_: `popularity` / `high-contrast` / `caring-model`（ADR-0139 已删）、把标识符直接渲染给用户、缩写成 `cb`、认为每档自带涨跌归属

**Up Tone（上涨色端）**:
在当前 Color Preference 的冷暖色对中，哪一端表示「上涨 / 多头 / 盈利」。`cool` = 冷色涨（绿 / teal / 蓝），`warm` = 暖色涨（红 / 红 / 橙）。用冷暖而非红绿描述，是因为 `colorblind` 档里既无红也无绿。与 Color Preference 严格正交，任何档都可翻。
_Avoid_: `redGreenReverse`、`upColor: "green" | "red"`（两者在 `colorblind` 档上不成立）、「反转」这个说法（它预设了某一档是正向）

**Text Tone / Fill Tone（文字口径 / 填充口径）**:
同一个涨跌语义色的两种用途。文字口径用于文字/图标，填充口径用于带白字的实心面（按钮 / 药丸 / 蜡烛）。ADR-0366 起两者都取配色档原值、两档同色；light 不再为 AA 压暗，文字口径因此也不保证对小字号达标（取舍与豁免见 ADR-0366）。两槽仍分开：消费点按用途引用，不互相顶替。
_Avoid_: 把两个口径合并成一个槽、为 light 档单独手填一套压暗值、用文字口径顶替实心填充（或反之）

**Hide Balances（隐私遮罩）**:
遮住一切「我有多少钱」类数字的单一开关：权益 / 余额 / 名义价值 / 保证金 / PnL / ROE / 分配金额。不遮价格、数量、杠杆倍数、风险率与市场行情——那些遮了页面就读不懂（ADR-0137）。
_Avoid_: `hidePnl`（已退役）、「只遮盈亏」这个概念、把它当作账户级隐私设置（它只是本机展示开关）

**Position Size Unit（持仓规模单位）**:
持仓卡 Size 格的展示单位：`base` = 币数，`quote` = USDC 名义价值（|size| × mark）。只改呈现，与下单区的 Order Size Unit 相互独立——在卡上切换不改下单区，反之亦然。
_Avoid_: 复用 `orderSizeUnit` 表达它、`coin` / `usd`（设计稿 mock 的键值，与本包 base/quote 词汇不一致）
