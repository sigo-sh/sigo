# Sigla — 仓库级 Context（品牌 / 身份）

> 本仓库是多 bounded-context 的。context 索引与关系见 [`CONTEXT-MAP.md`](./CONTEXT-MAP.md)，架构现状见 [`ARCHITECTURE.md`](./ARCHITECTURE.md)；业务术语住在各 `contexts/<ctx>/CONTEXT.md`（横向技术底座在 `packages/<pkg>/CONTEXT.md`）。
> 本文件只保留**跨 context 的仓库级术语**——品牌、产品定位等不归任何单一 context 的概念。

## 设计意图

产品定位是 **Personal Trading Agent**:跑在 Hyperliquid 上的个人 AI 交易 Agent,钥匙始终在用户手里。聊天是主入口,交易终端是底座([ADR-0232](./docs/adr/0232-product-positioning-personal-trading-agent-chat-first.md))。

技术角色是 **Hyperliquid Builder**——所有下单 action 携带 builder code,在 HL 撮合上为本前端产生 builder fee 分成;只读展示与官方前端 [`app.hyperliquid.xyz`](https://app.hyperliquid.xyz) 逐位对齐。协议 / 撮合 / 链都跑在 Hyperliquid L1,本前端是下游(Downstream)消费方,经各 context 的防腐层(ACL)把 HL SDK 的 shape 翻译成本仓领域语言。

产品覆盖 HL 全功能面(Perps / Spot / Vaults / Staking / Portfolio / 出入金),按 bounded context 分解,每个 context 一个包。原自有后端(StarkEx 签名、V1/V2 子账户、V2 API 凭证等)整体作废,不留兼容层。

## Language（仓库级）

**Sigla（产品品牌）**:
本前端的产品品牌名，规范形态为标题式单词 **`Sigla`**（首字母大写、不带 `Exchange`/`DEX` 后缀；全大写场景用 `SIGLA`）。品牌资产、SEO 文案、Privy 登录 logo、字体族、Web 域名（`sigla.pro`，testnet 为 `testnet.sigla.pro`）、npm 包 scope（`@sigla/*`）、深链 scheme（`sigla` / `sigla-testnet`）一律以此为准。改名理由、候选与否决项与旧名追溯见 [ADR-0304](./docs/adr/0304-brand-rename-to-sigla.md)。
_Avoid_: `Sigla Exchange`/`SiglaX` 变体、把 Sigla 当作"另一套协议"（它就是本 HL Builder 前端，不是新后端）

**Twin Candles（品牌标）**:
Sigla 的品牌标：两根叠放的 K 线蜡烛，大的是用户（半闭眼在休息），小的是用户的 agent（睁眼盯着行情），概念「你睡，它盯」。只用黑白；3D 只用于 App 图标，其余出口一律平面。几何与各端资产的单一源头是 [`packages/brand`](./packages/brand/CONTEXT.md)，决策见 [ADR-0342](./docs/adr/0342-brand-mark-twin-candles-black-and-white.md)。
_Avoid_: Depth Bars（旧标）、在 app 里另存一份 logo 坐标、给标上品牌色

**Personal Trading Agent（产品品类）**:
Sigla 的产品品类：属于用户个人的 AI 交易 Agent，替用户研究、盯盘、按用户定的规则执行，资产与签名始终由用户掌握。用户的主入口是与 Bot 的对话；交易终端是底座，供用户自己动手（ADR-0232）。
_Avoid_: 第三方客户端 / third-party client（面向用户的文案）、交易终端（作为品类）、AI 量化平台、托管式自动交易

**Hyperliquid Builder**:
本仓库的技术角色与商业模式（不是产品定位，见 Personal Trading Agent）——在 Hyperliquid L1 撮合之上挂一个前端，所有用户订单的 `b` 字段携带本前端的 builder 地址与最大 fee bps，HL 撮合时把约定比例的手续费分配给本前端。该角色仅依赖 HL 公开协议，不依赖任何中心化服务。(builder code 字段语义见 [account context](./contexts/account/CONTEXT.md) 的「Builder Code」词条。)
_Avoid_: HL 后端集成商、HL OEM、HL 白标客户、HL 经纪商

**Sigla 用户（Sigla User）**:
拥有 Sigla 个人资料与社交关系的产品身份，独立于本机钱包条目和交易授权。用户名变化不会使其成为另一个用户。
_Avoid_: 本机账户、主钱包、Agent Wallet、交易会话

**用户名（Username）**:
Sigla 用户个人资料中的唯一公开名称，用于让其他用户准确识别该用户；变更用户名不改变用户身份及其关注关系。它与可重复的公开昵称、钱包地址分别表达不同概念。
_Avoid_: 昵称、本机账户名、钱包地址、把用户名当作钱包控制权证明

**公开昵称（Display Name）**:
Sigla 用户个人资料中的展示名称，允许不同用户使用相同昵称。它不等同于只在本设备保存的账户名。
_Avoid_: 用户名、唯一身份标识、本机账户备注

**旧用户名保留（Username Hold）**:
用户改名后，原用户名暂时不能被其他用户认领的状态；保留期结束后可以重新分配。它不延长用户下一次改名的冷却时间，也不代表永久别名。
_Avoid_: 当前用户名、改名冷却、永久占用

**关注（Follow）**:
一个 Sigla 用户对另一个用户建立的单向关系，双方是否相互关注分别成立。它不是邀请关系，也不代表任何钱包操作授权。
_Avoid_: 好友、邀请人、交易委托

**用户收藏（User Favorites）**:
归属于一个 Sigla 用户、可跨设备共享的市场收藏集合，不同用户的集合相互独立。
_Avoid_: 本机收藏、用户间的关注关系

**本机收藏（Local Favorites）**:
保留在当前设备、尚未归属于某个 Sigla 用户的市场收藏集合，独立于各用户的收藏。
_Avoid_: 用户收藏、默认属于首个登录用户的收藏

**Supported Locale（受支持 locale）**:
产品声明对外提供的语言，唯一声明处是 `@sigla/i18n-locales` 的 `LOCALES`（ADR-0094）。「受支持」= 已登记且四套 catalog 都有对应目录，用户能在切换器里选到、URL 前缀合法。**它不承诺有译文**——多数受支持 locale 目前是空 catalog、逐条回退英文源文本。问「我们支持多少语言」答的是这个数。
_Avoid_: 用「有 `.po` 文件」「lingui.config 里列了」「切换器里能看见」各自另立一份清单——这三者都必须是本词条的派生物，不是平行真相源

**Translated Locale（已翻译 locale）**:
受支持 locale 中真有实质译文的子集，按 catalog 非空 `msgstr` 覆盖率度量。与 Supported Locale 是**包含关系不是同义词**：说「支持 N 种语言」时若把两者混用，就是在把空 catalog 当成已交付的语言。
_Avoid_: 拿 Supported Locale 的数字对外宣称翻译覆盖；反过来也别因为没译文就把 locale 从 registry 里藏掉（藏掉只会让「登记了却没建 catalog」这类错误失去闸）

**English Source Copy（英文源文案）**:
所有本地化文案的语义基准。它先按 Sigla 的产品语气与所属协议的官方术语完成审校，再作为其他语言的翻译依据；目标语言不得自行修正或扩写英文源文案没有表达的产品含义。
_Avoid_: 英文翻译、把现有英文未经审校就视为不可修改的原文、在目标语言里静默修正文案语义

**Release-ready Locale（可发布 locale）**:
译文完整、业务术语一致、变量与复数结构正确，并已通过关键交易、授权、资金和风险场景审校的 locale。仅有非空译文或自动翻译不构成可发布状态。
_Avoid_: 把 Translated Locale、机器初译完成、零空 `msgstr` 任一单项称为可发布

**Native-reviewed Locale（母语审校 locale）**:
在可发布标准之上，已由熟悉金融交易产品的目标语言母语审校者检查自然度、地域习惯与高风险文案的 locale。技术校验或模型自检不能替代该状态。
_Avoid_: AI-reviewed、technical validation、把“母语使用者看过少量页面”称为全量母语审校

**Upstream Localized Content（上游本地化内容）**:
由 Hyperliquid、Polymarket 或嵌入式第三方产品按 locale 提供的市场标题、结果或界面文本。它可以改善目标语言体验，但不属于 Sigla 自有译文，也不受 Sigla 术语表与完整性承诺；缺失时逐字段回退英文，绝不以另一语言变体冒充目标 locale。
_Avoid_: Sigla translation、把上游部分覆盖称为该 locale 已完整翻译、用简体中文填充繁体中文

**离线成交提醒（Offline Fill Notice）**:
用户未打开 Sigla 时，提示其账户已有成交的信息通知；通知本身不承诺及时送达，也不构成订单或资金状态的权威证明。
_Avoid_: 强平预警、风险保障、把通知送达等同于当前订单状态

**本人账户通知订阅（Owned-Account Notice Subscription）**:
用户证明自己控制主钱包后，为当前设备上某个本人账户开启的持续提醒关系，按提醒种类（成交提醒 / bot 推送）分别开启。一台设备可同时订阅多个本人账户；切换活跃账户、关闭 App 或长期未打开都不终止该关系，只有移除该账户或登出才终止。
_Avoid_: 任意观察地址、把本地恢复的读账户地址当作已证明归属、把管理凭据过期当作订阅结束

## per-context glossary

业务术语已迁至各 context（见 [`CONTEXT-MAP.md`](./CONTEXT-MAP.md)）：

- [Shared Kernel](./packages/shared-kernel/CONTEXT.md) — HL SDK、HyperliquidTransport、Money/BigNumber、NetworkConfig
- [Account & Authorization](./contexts/account/CONTEXT.md) — Master/Agent Wallet、Builder Fee、Enable Trading、单账户上下文、Privy
- [Perps Trading](./contexts/perps/CONTEXT.md) — PerpMarket、coin、价格规则、MarginService、下单面板、OrderSession
- [Spot Trading](./contexts/spot/CONTEXT.md) — SpotMarket、spot 精度规则
- [Vaults](./contexts/vaults/CONTEXT.md) — vault / vaultTransfer
- [Staking](./contexts/staking/CONTEXT.md) — HYPE 质押 / tokenDelegate
- [Funds Movement](./contexts/funds/CONTEXT.md) — Universal Deposit/Withdraw、Plan B / fun.xyz
- [Portfolio](./contexts/portfolio/CONTEXT.md) — 读投影 / 账户级聚合历史
