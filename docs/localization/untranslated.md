# 留英文的条目与本轮译文来源（SIGLA-531）

本文回答两个问题，避免下一轮把同样的东西当成「漏译」重开票：

1. catalog 里哪些条目**故意**不译 / 故意留空，依据是什么；
2. 2026-09-07 这批新译文是谁写的、处于什么状态。

## 一、本轮译文的来源与状态

SIGLA-531 之前，web / mobile catalog 里有整块功能从未送翻（staking、lending、leaderboard、
trailing stop、TWAP 边界、Chase、指标面板、分享卡、充提），17 个 locale 一起空，
lingui 对空 `msgstr` 回退英文源，所以线上表现是「中文 / 日文 / 韩文界面里成片露英文」。

本轮按 **路线 B** 补齐：**agent 依据 `reviews/<locale>.md` 的 terminology baseline 起草，
`review-status.json` 保持原状等母语者校对**。具体做法：

- 72 条 web 缺口直接从 mobile catalog 回填——**逐条核过语境**才搬，不是按 msgid 盲搬。
  两条没搬：
  - web 裸 `Close` 是 MarketSelector 的快捷键提示（Esc 关闭面板），mobile 裸 `Close` 是
    **平仓**；按 web 自己的语义单独译，不复用 mobile 值。
  - web 裸 `Markets` 只被 landing 引用（见下节），mobile 是底部导航；不跨壳搬。
- 其余 313 个 msgid × 各自缺的 locale = 4734 条按 baseline 起草。
- 同一 msgid **两壳同时缺译**时，两壳填同一句，避免同一概念两壳不同说法。
- ⚠️ **只有一侧缺译**时，本轮只补缺的那一侧、没有回头统一另一侧的既有措辞。结果是 19 个
  msgid 现在两壳读法不同，其中真正的术语分歧只有 chase 一族：web 早先把 chase 当普通名词译
  （`Chase distance` → ja「追跡距離」/ ko「추격 거리」/ pt「Distância de perseguição」），mobile 与
  订单类型标签 `Chase`（17 个 locale 全保留英文）对齐，写作「Chase 幅 / Chase 간격 / Distância de
  chase」。**没有照搬 web 的值**，因为那样会把 web 自己的不一致（同一屏上订单类型叫 `Chase`、
  距离却叫「追跡」）抄进 mobile；其余十几条是同义改述（`Modifying this order type is not
  supported` 之类），不影响理解。两壳取齐哪一侧是产品用词决策，留作后续。

**这批译文没有母语签字。** `docs/localization/review-status.json` 未被本轮改动：
`zh-CN` / `zh-TW` 仍是 `release-ready`，其余 14 个 target locale 仍是 `draft`。
⚠️ 注意 `zh-CN` / `zh-TW` 这两个 `release-ready` locale 也收到了本轮的新起草条目
（它们同样属于「整块没送翻」的那批），**这些新条目本身尚未经过母语复核**——
`release-ready` 说的是该 locale 既有内容的验收状态，不覆盖本轮新增的这几百条。

## 二、任何 locale 都不译的条目（`DO_NOT_TRANSLATE_MSGIDS`）

登记在 `scripts/i18n-target-quality-rules.mjs`，质量闸双向钉住：**空 = 合规**
（lingui 回退英文源正是期望渲染），**填了不等于源串的值 = 报红**。

| msgid | 为什么 |
| --- | --- |
| `{0}` | 订单基准输入框把用户输入的数值原样回显，整条 msgid 就是一个 ICU 占位符，没有可译的自然语言 |
| `—` | 预测搜索结果行「无数据」的排版破折号 |
| `HIP-3` | Hyperliquid 协议标准名（HIP = Hyperliquid Improvement Proposal），与 `HIP-1` / `HIP-2` 同族 |

收录门槛刻意很高。**能按 locale 语域译出名字的不进本表**——同批出现的
`Layer 1` / `Layer 2` / `FX` / `Gaming` / `TradFi` / `Pre-IPO` / `Pre-launch` 都是市场分类标签，
mobile 已按各 locale 译过（`Layer 1` 在 zh-CN 是「一层网络」、在 de-DE 保留 `Layer 1`），
本轮照搬 mobile 的既有判断，不当成不可译项。

## 三、landing 文案：只对 `LANDING_READY_LOCALES` 计缺口

62 个 msgid 的 `#:` 引用**全部**落在 `apps/web/src/pages/landing/`，只有 `en-US` / `zh-CN`
（`packages/i18n-locales` 的 `LANDING_READY_LOCALES`）会产出 landing 静态页面，
其余 14 个 locale 根本渲染不到这些字。质量闸据此对清单外 locale 不把 landing 空串计为缺口。

三条约束让这个豁免不会沉默地固化：

- **判据是派生的**，不是手列 msgid：entry 的 `#:` 引用必须**全部**在 landing 目录下才算数，
  landing 与产品面共用的 msgid（如 `Balance`）不在豁免内。
- **按 locale 收窄**：某个 locale 一旦被提升进 `LANDING_READY_LOCALES`，它的 landing 空串
  立刻重新报红。
- **抄件有漂移守卫**：闸自己读 `packages/i18n-locales/src/index.ts` 的 `LANDING_READY_LOCALES`
  字面量对拍，抄件与单一真相源不一致即红。

landing 的多语言发布是 SIGLA-93 的范围；提升一个 locale 需要该语言的 OG 位图与母语签字
（先例见 SIGLA-356 → SIGLA-357 的 zh-CN），不是补几条 `msgstr` 就能了事，因此本票不代劳。

`scripts/i18n-target-quality-fixtures.mjs` 给上面两条豁免各造了坏样本，证明闸**会**红。

## 四、逐 locale 选择「填英文原词」的条目

这些不在登记表里（它们在别的 locale 是译了的），只是**该 locale 的 `msgstr` 逐字等于英文**。
依据是 `README.md`「选词判据：留英文还是照译」里的第三种读数——**证据不足就退回英文**，
不硬造词。

| 条目 | 填英文的 locale | 依据 |
| --- | --- | --- |
| `Maker` / `Taker` | 全部 16 个 target locale | 交易所角色名；zh-CN / zh-TW 既有译文本身就逐字是 `Maker` / `Taker`，`id-ID` / `ms-MY` / `vi-VN` 更把它们登记进了各自规则模块的 `neverTranslate`。与 SIGLA-518「故意留空回落英文」是同一结论，只是改为显式填英文，好让闸能区分「决定了」与「没送翻」 |
| `O {line}` / `U {line}` | 除 zh-CN / zh-TW 外全部 | 体育赔率格的大/小分**缩写**。zh 用「大 / 小」，但其余语言找不到该语言体育赔率语域里稳定的单字母缩写实证；同屏的可读版 `Over {line}` / `Under {line}` 已照译 |
| `Moneyline` / `Spread` / `Total`（`sports odds column`） | 除 zh-CN / zh-TW 外全部 | 美式体育盘口名，各语言博彩界面普遍直接沿用 |
| `TIF` / `Time in Force` | 全部 | 交易所通用缩写与其展开式，glossary 同族（`PnL` / `TWAP` / `APR` / `TVL`）的处理一致 |
| `APY` / `LTV` | 全部 | 金融指标缩写，同上 |
| `Chase`（订单类型） | 除 zh-CN / zh-TW 外全部 | HL 订单类型的产品名；zh 沿用既有「追价单」 |
| `Trailing`（订单类型） | 除 `fr-FR`（`Suiveur`）与 zh（「跟踪止损 / 追蹤停損」）外全部 | 同上；`Trailing Stop` 则在 de / fr / ru / ko / ja / zh 有本地说法，其余保留英文 |
| `Retracement` | `de-DE` / `fr-FR` / `pt-PT` / `tr-TR` / `th-TH` / `id-ID` / `ms-MY` / `fil-PH` | 这些 locale 的交易语域里找不到稳定对应词的实证；有实证的照译（es `Retroceso`、it `Ritracciamento`、ru「откат」、vi「Mức hồi」、zh「回撤」、ja「リトレースメント」、ko「되돌림」） |
| `O` / `H` / `L` / `C`（`chart-ohlc`） | 除 zh-CN / zh-TW 外全部 | K 线读数行的**单字母**图例缩写。zh 有稳定单字（开 / 高 / 低 / 收），其余语言的 K 线图例语域里找不到单字母对应的实证——译成整词（`Apertura` / `Höchst` …）会撑破那一行的排版，也不是这些语言的行情图例写法 |
| `Vol`（`chart-ohlc`） | 除 zh-CN / zh-TW 外全部 | 同上一行，`Vol` 是 `Volume` 的通用缩写；zh 沿用 catalog 既有的「成交量」。处理同 `TIF` / `APY` 这类缩写：有本地稳定短形的照译，没有的留英文 |
| `tick size` | `it-IT` / `pt-PT` / `tr-TR` / `th-TH` / `vi-VN` / `ms-MY` / `id-ID` / `fil-PH` | 沿用 catalog 里既有同族条目的处理（`Price precision exceeds this market's tick size` 在这些 locale 早已保留英文）；有既有译法的照译（fr「pas de cotation」、es「tamaño de tick」、ru「размер тика」、de「Tick-Size」、ko / ja 音译、zh「tick 规则」） |

`Spot` / `Perps` / `Vault` / `Long` / `Short` / `Builder` / `Cross` / `Isolated` /
`Post Only` / `Reduce Only` 在 `fil-PH` / `id-ID` / `ms-MY` / `th-TH` / `vi-VN` 是
各自规则模块 `neverTranslate` 的既有登记项，本轮照办，不再单列。

## 五、顺带修正的两处既有术语

本轮让 staking 面第一次整页出译文，把同页原有的两条错译一并改掉，避免同屏两种叫法：

- `ko-KR`：`Validator` 由「검증기」（验证**设备**）改为「검증인」，`No validators found` 同步。
- `ms-MY`：`Validator` 由生造词「Sahator」改为 `Validator`，`No validators found` 同步。

两壳同步改，否则同一个概念在 web 与 mobile 上会是两种叫法（这两条 web 值本来就是从 mobile
回填过去的）。同页其余术语未动。
