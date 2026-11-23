/* eslint-disable no-restricted-syntax -- 本文件是**上游内容的录制**（Upstream Localized Content），
   不是 Sigla 自己的用户可见文案：这里的中文是 Polymarket 返回的 event 标题 / 腿名原文，正是契约
   测试要对拍的东西，走 Lingui 英文源既不可能也会把录制改成伪造。ADR-0059 那条闸管的是我们自己写的
   文案，与上游 payload 无关——这也正是本票要求「上游本地化内容不计入 Sigla 自有 translation
   completeness」的落地形态。 */
/**
 * 上游 Prediction 内容的**本地化三态**——`gamma /events/keyset` 的**实测录制**（2026-09-07，
 * 同一批 `order=volume24hr` 结果分别按 `locale=`（不传）/ `zh` / `th` 各取一次，字段裁剪见下）。
 *
 * 🔴 **为什么必须录成夹具**：Polymarket 官方文档只列了 `locale` 这个参数，**没写它对逐个字段的
 * 行为**（[List events (keyset pagination)](https://docs.polymarket.com/api-reference/events/list-events-keyset-pagination)）。
 * 而「翻译缺一半时会发生什么」正是我们要保证的那件事 ⇒ 契约只能由固定夹具 + 契约测试钉住，
 * 不许靠印象。实测结论（100 event × 2 locale 全量对拍）：
 *
 *   · 上游**自己就做逐字段回退**：未翻译的字段原样返回**英文**，从不返回空串 / null
 *     （blank 0/100、null 0/100，market 层 `question`/`groupItemTitle` 同）。
 *   · 翻译覆盖率按语言差很多（zh 93/100 译了标题，th 只有 12/100）⇒ 「部分本地化」是**常态**不是边角。
 *   · `id` / `slug` / `conditionId` / `clobTokenIds` / `image` / `icon` / 金额**逐字节与英文相同**
 *     ⇒ event identity 与行情数字不随 locale 漂。
 *
 * 裁剪说明：只留下游真消费的 event/market 字段；Fed 那条原有 5 条腿，这里留前 3 条
 * （多腿 negRisk 的形态已由 3 条充分体现，全留只是让夹具更长）。
 *
 * 🔴 **本夹具录下了 SIGLA-358 之外的一个实活缺陷，已由 SIGLA-564 修掉**：`locale=zh` 会把 Fed 那条的
 * **`outcomes` 一并译成 `["是","否"]`**，而当时的 `PredictionMarket.isYesNo` 拿的是字面量
 * `"Yes"`/`"No"` ⇒ `yesToken` 为 null ⇒ `projectPredictionCard` **返回 null、整张卡从浏览网格里
 * 消失**（不只是概率没了）。
 *
 * 修法（SIGLA-564）：判别侧与展示标签分家——`OutcomeToken.side` 由**英文基线 join**（key =
 * `conditionId`，取数层 `annotateCanonicalOutcomes` 贴成 `canonicalOutcomes`）在 ACL 裁定，
 * `label` 仍是上游原文。∴ **本文件的 `outcomes` 一个字都不许改回英文**——「上游把判别式也译了」正是
 * 契约测试要对拍的东西。
 *
 * 2026-09-08 复量（同口径 `/events/keyset`，`order=volume24hr`，limit 100 = 2774 条 market）：
 * 15 个 Gamma locale 里 **13 个翻 `Yes`/`No`**，只有 `en` / `ms` 一条不翻——**`th` 已不再是「一个字段
 * 都没译」**（788/2774 被译），下面那条 th 录制钉的是 2026-09-07 那一刻的形态。`Up`/`Down` 同样被译，
 * 且同一门语言内**多种译法并存**（`zh`：`涨/跌` 与 `上涨/下跌`；`de` 一门语言五组）⇒ 归一化表这条路
 * 走不通。`Over`/`Under` 今天一条没译（461 条全等），但那是观测不是契约。见
 * `.scratch/sigla-564/FINDINGS.md`。
 */
import type { GammaEventDto, GammaMarketDto } from "../map/gammaDto";

/**
 * 录制的 market 形状 = 我们真消费的字段（`GammaMarketDto`）+ **零消费者的 `question`**。
 *
 * `question` 特意录进来：它是本契约**最直观的证据**（同一条腿在 zh 下是中文、在 th 下逐字是英文），
 * 但 `GammaMarketDto` 按 WireGate 纪律只声明消费得到的字段 ⇒ 直接标 `GammaEventDto` 会被
 * excess-property 检查拒掉。故在夹具侧扩一层，而不是往生产 DTO 上加没人读的字段。
 */
interface RecordedGammaMarket extends GammaMarketDto {
  /** 腿标题；本仓无消费者，只作契约证据。 */
  readonly question: string;
}

/** 录制的 event 形状（markets 换成上面那层）；仍可原样喂给收 `GammaEventDto` 的函数。 */
interface RecordedGammaEvent extends Omit<GammaEventDto, "markets"> {
  readonly markets: readonly RecordedGammaMarket[];
}

/** **英文基线**（不传 `locale`）：多腿 negRisk 事件（Fed 9 月决议）。 */
export const FED_EVENT_EN: RecordedGammaEvent = {
  id: "481717",
  slug: "fed-decision-in-september-762",
  title: "Fed Decision in September?",
  image:
    "https://polymarket-upload.s3.us-east-2.amazonaws.com/fed-decision-in-september-762-c4RyWuxRPo1L.jpg",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/fed-decision-in-september-762-c4RyWuxRPo1L.jpg",
  endDate: "2026-09-16T00:00:00Z",
  volume: 99963912.29210521,
  volume24hr: 1799217.033397,
  liquidity: 6847034.1087,
  negRisk: true,
  closed: false,
  markets: [
    {
      id: "2252242",
      conditionId: "0x5e464d85eb49f22d876f3ed6168a7db5e2288e9ae1eb91effd2758e994676f86",
      groupItemTitle: "50+ bps decrease",
      question: "Will the Fed decrease interest rates by 50+ bps after the September 2026 meeting?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["97186030785608128217926542396950266594898339988989015155120280107165449433603", "81470465080656150088482886298356783621062802919110096763062861781139262816347"]',
      outcomePrices: '["0.0015", "0.9985"]',
      closed: false,
      active: true,
    },
    {
      id: "2252243",
      conditionId: "0xac02cbb049e46d6a3627c0fdf52fa554982a9025d45968207b362acb6ca4b830",
      groupItemTitle: "25 bps decrease",
      question: "Will the Fed decrease interest rates by 25 bps after the September 2026 meeting?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["57748138085022719760345772310040703848567377822400132842014290209986511882046", "28239418772633645184924651434956000849078365566842629564562475378531350731731"]',
      outcomePrices: '["0.0035", "0.9965"]',
      closed: false,
      active: true,
    },
    {
      id: "2252244",
      conditionId: "0xa3b36b2d6104d34af4e6c6215fc818e43352e78a748fbfb0b85e3a35f71dec9a",
      groupItemTitle: "No change",
      question: "Will there be no change in Fed interest rates after the September 2026 meeting?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["5615282760875985231868508008056959876238536896643315063916840237042205273721", "97050921740416192996389806693742575608111328819185493163189880975611314813724"]',
      outcomePrices: '["0.505", "0.495"]',
      closed: false,
      active: true,
    },
  ],
} as const;

/** **完整本地化**（`locale=zh`）：event 标题 + 每条腿的 `question`/`groupItemTitle` 全译。 */
export const FED_EVENT_ZH_FULLY_LOCALIZED: RecordedGammaEvent = {
  id: "481717",
  slug: "fed-decision-in-september-762",
  title: "美联储9月份的决定？",
  image:
    "https://polymarket-upload.s3.us-east-2.amazonaws.com/fed-decision-in-september-762-c4RyWuxRPo1L.jpg",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/fed-decision-in-september-762-c4RyWuxRPo1L.jpg",
  endDate: "2026-09-16T00:00:00Z",
  volume: 99963912.29210521,
  volume24hr: 1837523.968707,
  liquidity: 6820714.39215,
  negRisk: true,
  closed: false,
  markets: [
    {
      id: "2252242",
      conditionId: "0x5e464d85eb49f22d876f3ed6168a7db5e2288e9ae1eb91effd2758e994676f86",
      groupItemTitle: "下调50个基点以上",
      question: "美联储会在2026年9月会议后下调利率50个基点以上吗？",
      outcomes: '["是", "否"]',
      clobTokenIds:
        '["97186030785608128217926542396950266594898339988989015155120280107165449433603", "81470465080656150088482886298356783621062802919110096763062861781139262816347"]',
      outcomePrices: '["0.0015", "0.9985"]',
      closed: false,
      active: true,
    },
    {
      id: "2252243",
      conditionId: "0xac02cbb049e46d6a3627c0fdf52fa554982a9025d45968207b362acb6ca4b830",
      groupItemTitle: "降息25个基点",
      question: "美联储将在2026年9月会议后降息25个基点吗？",
      outcomes: '["是", "否"]',
      clobTokenIds:
        '["57748138085022719760345772310040703848567377822400132842014290209986511882046", "28239418772633645184924651434956000849078365566842629564562475378531350731731"]',
      outcomePrices: '["0.0035", "0.9965"]',
      closed: false,
      active: true,
    },
    {
      id: "2252244",
      conditionId: "0xa3b36b2d6104d34af4e6c6215fc818e43352e78a748fbfb0b85e3a35f71dec9a",
      groupItemTitle: "不变",
      question: "2026年9月会议后，美联储利率会不会保持不变？",
      outcomes: '["是", "否"]',
      clobTokenIds:
        '["5615282760875985231868508008056959876238536896643315063916840237042205273721", "97050921740416192996389806693742575608111328819185493163189880975611314813724"]',
      outcomePrices: '["0.505", "0.495"]',
      closed: false,
      active: true,
    },
  ],
} as const;

/** **英文基线**（不传 `locale`）：赛事盘（英超 Everton vs Man Utd）。 */
export const EPL_EVENT_EN: RecordedGammaEvent = {
  id: "899514",
  slug: "epl-eve-mun-2026-09-06",
  title: "Everton FC vs. Manchester United FC",
  image:
    "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/premier+league.jpg",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/premier+league.jpg",
  endDate: "2026-09-06T13:00:00Z",
  volume: 9652477.17353301,
  volume24hr: 9436656.671918983,
  liquidity: 961770.30698,
  negRisk: true,
  closed: false,
  ended: true,
  startTime: "2026-09-06T13:00:00Z",
  live: false,
  markets: [
    {
      id: "3829888",
      conditionId: "0x6a368c7b3755a6f5f38f04576cc1ef10c920de3a0171682b7fede7d92d4646d8",
      groupItemTitle: "Everton FC",
      question: "Will Everton FC win on 2026-09-06?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["27524914277188394599129358581124554508969363494727333090991438670205314248658", "56488621289897904490191547908042532459046119368312029925320763014326464302555"]',
      outcomePrices: '["0", "1"]',
      closed: true,
      active: true,
      sportsMarketType: "moneyline",
    },
    {
      id: "3829894",
      conditionId: "0x4395ea43be6ccbd024a64bec510f77ed4861d4b583b096d2fe21874f40763437",
      groupItemTitle: "Draw (Everton FC vs. Manchester United FC)",
      question: "Will Everton FC vs. Manchester United FC end in a draw?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["5465232395319265170391570904122331836829225968732625842299749089182452477268", "95978065120483608191574090703749917726003852040660883057639015817620309608002"]',
      outcomePrices: '["0.9995", "0.0005"]',
      closed: false,
      active: true,
      sportsMarketType: "moneyline",
    },
    {
      id: "3829899",
      conditionId: "0x19e8feda52508bc0572bebdc6e683defe1a5cf0664c4ce6044447b439f625918",
      groupItemTitle: "Manchester United FC",
      question: "Will Manchester United FC win on 2026-09-06?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["83179568795763809221087047886460646888755192722768890848153956207046075375116", "86775777110177866507796564989484901171581885110789838675212955224870095578069"]',
      outcomePrices: '["0", "1"]',
      closed: true,
      active: true,
      sportsMarketType: "moneyline",
    },
  ],
} as const;

/** **部分本地化**（`locale=zh`）：event 标题译了，三条腿的 `question`/`groupItemTitle` 上游**自己回退英文**。 */
export const EPL_EVENT_ZH_PARTIALLY_LOCALIZED: RecordedGammaEvent = {
  id: "899514",
  slug: "epl-eve-mun-2026-09-06",
  title: "埃弗顿足球俱乐部与曼联足球俱乐部的比赛",
  image:
    "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/premier+league.jpg",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/premier+league.jpg",
  endDate: "2026-09-06T13:00:00Z",
  volume: 9652477.17353301,
  volume24hr: 9436656.671918983,
  liquidity: 961770.30698,
  negRisk: true,
  closed: false,
  ended: true,
  startTime: "2026-09-06T13:00:00Z",
  live: false,
  markets: [
    {
      id: "3829888",
      conditionId: "0x6a368c7b3755a6f5f38f04576cc1ef10c920de3a0171682b7fede7d92d4646d8",
      groupItemTitle: "Everton FC",
      question: "Will Everton FC win on 2026-09-06?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["27524914277188394599129358581124554508969363494727333090991438670205314248658", "56488621289897904490191547908042532459046119368312029925320763014326464302555"]',
      outcomePrices: '["0", "1"]',
      closed: true,
      active: true,
      sportsMarketType: "moneyline",
    },
    {
      id: "3829894",
      conditionId: "0x4395ea43be6ccbd024a64bec510f77ed4861d4b583b096d2fe21874f40763437",
      groupItemTitle: "Draw (Everton FC vs. Manchester United FC)",
      question: "Will Everton FC vs. Manchester United FC end in a draw?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["5465232395319265170391570904122331836829225968732625842299749089182452477268", "95978065120483608191574090703749917726003852040660883057639015817620309608002"]',
      outcomePrices: '["0.9995", "0.0005"]',
      closed: false,
      active: true,
      sportsMarketType: "moneyline",
    },
    {
      id: "3829899",
      conditionId: "0x19e8feda52508bc0572bebdc6e683defe1a5cf0664c4ce6044447b439f625918",
      groupItemTitle: "Manchester United FC",
      question: "Will Manchester United FC win on 2026-09-06?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["83179568795763809221087047886460646888755192722768890848153956207046075375116", "86775777110177866507796564989484901171581885110789838675212955224870095578069"]',
      outcomePrices: '["0", "1"]',
      closed: true,
      active: true,
      sportsMarketType: "moneyline",
    },
  ],
} as const;

/** **完全无本地化内容**（`locale=th`）：整条与英文基线逐字节相同，event 照样返回（不是 404、不是空字段）。 */
export const EPL_EVENT_TH_NOT_LOCALIZED: RecordedGammaEvent = {
  id: "899514",
  slug: "epl-eve-mun-2026-09-06",
  title: "Everton FC vs. Manchester United FC",
  image:
    "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/premier+league.jpg",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/premier+league.jpg",
  endDate: "2026-09-06T13:00:00Z",
  volume: 9652477.17353301,
  volume24hr: 9436656.671918983,
  liquidity: 961770.30698,
  negRisk: true,
  closed: false,
  ended: true,
  startTime: "2026-09-06T13:00:00Z",
  live: false,
  markets: [
    {
      id: "3829888",
      conditionId: "0x6a368c7b3755a6f5f38f04576cc1ef10c920de3a0171682b7fede7d92d4646d8",
      groupItemTitle: "Everton FC",
      question: "Will Everton FC win on 2026-09-06?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["27524914277188394599129358581124554508969363494727333090991438670205314248658", "56488621289897904490191547908042532459046119368312029925320763014326464302555"]',
      outcomePrices: '["0", "1"]',
      closed: true,
      active: true,
      sportsMarketType: "moneyline",
    },
    {
      id: "3829894",
      conditionId: "0x4395ea43be6ccbd024a64bec510f77ed4861d4b583b096d2fe21874f40763437",
      groupItemTitle: "Draw (Everton FC vs. Manchester United FC)",
      question: "Will Everton FC vs. Manchester United FC end in a draw?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["5465232395319265170391570904122331836829225968732625842299749089182452477268", "95978065120483608191574090703749917726003852040660883057639015817620309608002"]',
      outcomePrices: '["0.9995", "0.0005"]',
      closed: false,
      active: true,
      sportsMarketType: "moneyline",
    },
    {
      id: "3829899",
      conditionId: "0x19e8feda52508bc0572bebdc6e683defe1a5cf0664c4ce6044447b439f625918",
      groupItemTitle: "Manchester United FC",
      question: "Will Manchester United FC win on 2026-09-06?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["83179568795763809221087047886460646888755192722768890848153956207046075375116", "86775777110177866507796564989484901171581885110789838675212955224870095578069"]',
      outcomePrices: '["0", "1"]',
      closed: true,
      active: true,
      sportsMarketType: "moneyline",
    },
  ],
} as const;

/**
 * **完整本地化（非中文）**（`locale=de`）：同一条 Fed event 的德语录制（2026-09-08）。
 *
 * 存在的理由是把「被本地化的 locale」这件事从**中文**上解绑：zh 那条容易被读成「中文特有」，而实测
 * 15 个 Gamma locale 里 13 个都翻 `Yes`/`No`（德语 `["Ja","Nein"]`）。identity / clobTokenIds 与英文
 * 基线逐字节相同 ⇒ 同一把 `conditionId` join 就能定侧。
 */
export const FED_EVENT_DE_FULLY_LOCALIZED: RecordedGammaEvent = {
  id: "481717",
  slug: "fed-decision-in-september-762",
  title: "Fed-Entscheidung im September?",
  image:
    "https://polymarket-upload.s3.us-east-2.amazonaws.com/fed-decision-in-september-762-c4RyWuxRPo1L.jpg",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/fed-decision-in-september-762-c4RyWuxRPo1L.jpg",
  endDate: "2026-09-16T00:00:00Z",
  volume: 103150598.3848812,
  volume24hr: 2834890.565816,
  liquidity: 5822042.1449,
  negRisk: true,
  closed: false,
  markets: [
    {
      id: "2252242",
      conditionId: "0x5e464d85eb49f22d876f3ed6168a7db5e2288e9ae1eb91effd2758e994676f86",
      groupItemTitle: "Senkung um mehr als 50 Basispunkte",
      question:
        "Wird die Fed nach der Sitzung im September 2026 die Zinsen um mehr als 50 Basispunkte senken?",
      outcomes: '["Ja", "Nein"]',
      clobTokenIds:
        '["97186030785608128217926542396950266594898339988989015155120280107165449433603", "81470465080656150088482886298356783621062802919110096763062861781139262816347"]',
      outcomePrices: '["0.0015", "0.9985"]',
      closed: false,
      active: true,
    },
    {
      id: "2252243",
      conditionId: "0xac02cbb049e46d6a3627c0fdf52fa554982a9025d45968207b362acb6ca4b830",
      groupItemTitle: "Senkung um 25 Basispunkte",
      question:
        "Wird die Fed die Zinssätze nach der Sitzung im September 2026 um 25 Basispunkte senken?",
      outcomes: '["Ja", "Nein"]',
      clobTokenIds:
        '["57748138085022719760345772310040703848567377822400132842014290209986511882046", "28239418772633645184924651434956000849078365566842629564562475378531350731731"]',
      outcomePrices: '["0.0045", "0.9955"]',
      closed: false,
      active: true,
    },
    {
      id: "2252244",
      conditionId: "0xa3b36b2d6104d34af4e6c6215fc818e43352e78a748fbfb0b85e3a35f71dec9a",
      groupItemTitle: "Keine Änderung",
      question:
        "Wird es nach der Sitzung der Fed im September 2026 keine Änderung der Zinssätze geben?",
      outcomes: '["Ja", "Nein"]',
      clobTokenIds:
        '["5615282760875985231868508008056959876238536896643315063916840237042205273721", "97050921740416192996389806693742575608111328819185493163189880975611314813724"]',
      outcomePrices: '["0.475", "0.525"]',
      closed: false,
      active: true,
    },
  ],
} as const;

/** **英文基线**（不传 `locale`）：crypto up-or-down 单腿盘（BTC 日线），两侧是 `Up`/`Down`。 */
export const BTC_UPDOWN_EVENT_EN: RecordedGammaEvent = {
  id: "976673",
  slug: "bitcoin-up-or-down-on-september-8-2026",
  title: "Bitcoin Up or Down on September 8?",
  image: "https://polymarket-upload.s3.us-east-2.amazonaws.com/BTC+fullsize.png",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/BTC+fullsize.png",
  endDate: "2026-09-08T16:00:00Z",
  volume: 26382.634417,
  volume24hr: 26364.773633999994,
  liquidity: 23646.9766,
  negRisk: false,
  closed: false,
  seriesSlug: "btc-up-or-down-daily",
  markets: [
    {
      id: "4293892",
      conditionId: "0xfc212403d7ecbb857d300f20403b0e129109272203ce46fc865a8cb80d101ca0",
      groupItemTitle: null,
      question: "Bitcoin Up or Down on September 8?",
      outcomes: '["Up", "Down"]',
      clobTokenIds:
        '["61265659607611571989597927562517561686388056537051122315648513183093145440810", "91933384475937550855480471473382712488007131691626056922845225652447263854455"]',
      outcomePrices: '["0.68", "0.32"]',
      closed: false,
      active: true,
    },
  ],
} as const;

/**
 * **`Up`/`Down` 判别式也被本地化**（`locale=zh`，2026-09-08 实测录制）：`["涨","跌"]`。
 *
 * 🔴 同一批录制里 `zh` 对 up-or-down 还出现过 `["上涨","下跌"]`、`de` 一门语言就有五组译法
 * （`Hoch/Runter`、`Steigt/Fällt`、`Höher/Niedriger`、`Steigend/Fallend`、`Aufwärts/Abwärts`）
 * ——这正是「按语言维护一张归一化表」被否掉的实测依据。
 */
export const BTC_UPDOWN_EVENT_ZH_LOCALIZED: RecordedGammaEvent = {
  ...BTC_UPDOWN_EVENT_EN,
  title: "比特币在9月8日上涨还是下跌？",
  markets: [
    {
      ...BTC_UPDOWN_EVENT_EN.markets[0]!,
      question: "9月8日比特币是涨还是跌？",
      outcomes: '["涨","跌"]',
    },
  ],
} as const;

/** **英文基线**（不传 `locale`）：MLB 大小分盘（`sportsMarketType: "totals"`），两侧是 `Over`/`Under`。 */
export const MLB_TOTALS_EVENT_EN: RecordedGammaEvent = {
  id: "947639",
  slug: "mlb-cin-lad-2026-09-07",
  title: "Cincinnati Reds vs. Los Angeles Dodgers",
  endDate: "2026-09-08T02:10:00Z",
  volume: 316530.900408,
  volume24hr: 316530.900408,
  liquidity: 62810.4213,
  negRisk: false,
  closed: false,
  markets: [
    {
      id: "4311833",
      conditionId: "0xbc8070d34e897e3ec8cac34811d00e63bd5147dd55ac9ccc6342eb3c3a162504",
      groupItemTitle: "O/U 8.5",
      question: "Cincinnati Reds vs. Los Angeles Dodgers: O/U 8.5",
      outcomes: '["Over", "Under"]',
      clobTokenIds:
        '["67399004162096164760659008818768363514467272774192655129869273658278153253298", "57097751522935384144681707929669004614153744911592946284966567382826890132272"]',
      outcomePrices: '["0.26", "0.74"]',
      closed: false,
      active: true,
      sportsMarketType: "totals",
      line: 8.5,
      competitive: 0.9455370650529501,
      volumeNum: 31642.477166,
      liquidityNum: 15546.6635,
    },
  ],
} as const;

/**
 * **构造，非录制**：把上面那条 totals 盘的两侧改成中文。
 *
 * 🔴 标清楚是构造的：`Over`/`Under` 在 2026-09-08 的全量对拍里**一条都没被译**（461 条逐字与英文相同）
 * ⇒ 录不出这一态。但 `Yes`/`No` 与 `Up`/`Down` 都已经被译，第三组不译只是**今天的观测、不是契约** ⇒
 * 判别式得先在这一态下站得住，而不是等上游哪天开译时线上少画一整列 TOTAL 赔率。
 */
export const MLB_TOTALS_EVENT_HYPOTHETICALLY_LOCALIZED: RecordedGammaEvent = {
  ...MLB_TOTALS_EVENT_EN,
  markets: [
    {
      ...MLB_TOTALS_EVENT_EN.markets[0]!,
      outcomes: '["大","小"]',
    },
  ],
} as const;

/** **英文基线**（不传 `locale`）：单腿二元盘（Yes/No）——详情页 `binary` 那条渲染路的原料。 */
export const MERZ_BINARY_EVENT_EN: RecordedGammaEvent = {
  id: "73223",
  slug: "friedrich-merz-out-as-chancellor-of-germany-before-2027",
  title: "Friedrich Merz out as Chancellor of Germany before 2027?",
  image:
    "https://polymarket-upload.s3.us-east-2.amazonaws.com/friedrich-merz-out-as-chancellor-of-germany-in-2025-uyYzbnJj0tjS.jpg",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/friedrich-merz-out-as-chancellor-of-germany-in-2025-uyYzbnJj0tjS.jpg",
  endDate: "2027-01-01T04:59:00Z",
  volume: 854257.8810349999,
  volume24hr: 97151.23567299999,
  liquidity: 64881.038,
  closed: false,
  markets: [
    {
      id: "665513",
      conditionId: "0x176e84015b1cc54d470836ef1d8a60753e17fa232d9b55e9aa8dde580d03f436",
      groupItemTitle: "",
      question: "Friedrich Merz out as Chancellor of Germany before 2027?",
      outcomes: '["Yes", "No"]',
      clobTokenIds:
        '["27554074579538085152312757613342843137057353684724415806149658005255326639761", "100292172522149577922637436103132246456042318074117879550513151144706945321275"]',
      outcomePrices: '["0.165", "0.835"]',
      closed: false,
      active: true,
    },
  ],
} as const;

/** **完整本地化**（`locale=zh`，2026-09-08 录制）：同一条单腿二元盘，`outcomes` 被译成 `["是","否"]`。 */
export const MERZ_BINARY_EVENT_ZH_LOCALIZED: RecordedGammaEvent = {
  ...MERZ_BINARY_EVENT_EN,
  title: "弗里德里希·梅尔茨（ Friedrich Merz ）在2027年之前出任德国总理？",
  liquidity: 64169.0545,
  markets: [
    {
      ...MERZ_BINARY_EVENT_EN.markets[0]!,
      question: "腓特烈·梅尔茨在2027年前卸任德国总理？",
      outcomes: '["是", "否"]',
    },
  ],
} as const;

/* eslint-enable no-restricted-syntax -- 录制到此为止（本文件全是上游 payload，无我方文案）。 */
