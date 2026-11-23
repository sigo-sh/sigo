/**
 * gammaDto — Polymarket Gamma `GET /events` 的原始线格式类型（外部契约，仅 infrastructure 可见）。
 *
 * ⚠️ `outcomes` / `clobTokenIds` / `outcomePrices` schema 标 `string`，实为 **JSON 字符串化数组**
 * （Polymarket quirk，实测 `'["Yes", "No"]'`）——防腐边界 `mapGammaEvent` 一次性解析，下游永不再碰。
 * event 级 `volume` / `volume24hr` / `liquidity` 实测为 JSON **number**（非 string），`safeBN` 边界归一。
 * ⚠️ 决策 2 的「取 string 版而非 `*Num` float」限定 **market 级**，event 级无 string 版可取——见
 * ADR-0065 Addendum E。
 *
 * ⚠️ **一处例外**：`CanonicalOutcomesAnnotation.canonicalOutcomes` 是**我们自己贴上去的**，不是上游
 * 字段（SIGLA-564）——挂在这里是为了让线格式的编译期闸也管住它，见该类型的注释。
 *
 * 判官 = docs.polymarket.com（非 HL 文档）。见 findings/01-read-api.md。
 */

/**
 * **Sigla 自加的**（非上游）canonical outcome 标注 —— SIGLA-564 的英文基线 join 结果。
 *
 * 🔴 **这不是 Gamma 发来的字段**，是取数层按 `conditionId` 对齐英文基线后**贴上去**的：上游会把
 * `outcomes` 这个判别式一起本地化（实测 15 个 Gamma locale 里 13 个翻 `Yes`/`No`，`Up`/`Down` 在
 * 同一门语言内还有多种译法 ⇒ 归一化表这条路走不通），而 `isYesNo`/`isUpDown`/`isOverUnder` 三组
 * 判别式必须不随 locale 漂。
 *
 * 🔴 **必须跨过 BFF 线格式**：BFF 只裁字段、回的仍是 Gamma 形状，**壳侧会再跑一次 `mapGammaEvent`
 * 复原领域态** ⇒ 服务端算对了、线上不带，客户端复原时就退回按 label 判，bug 原地复活。挂在
 * `GammaMarketDto` 上（而不是另开一条类型）正是为了让 `MarketWireGate` 这道编译期闸也管住它。
 */
export interface CanonicalOutcomesAnnotation {
  /**
   * **英文基线**的 `outcomes`（与本 market 的 `outcomes`/`clobTokenIds` 逐 index 对齐的
   * stringified-JSON 数组，如 `'["Yes", "No"]'`）。
   *
   * 缺省 = 没做基线 join（英文请求、或基线那一发降级了）⇒ ACL 回落用 `outcomes` 自己当基线。
   */
  readonly canonicalOutcomes?: string | null;
}

export interface GammaMarketDto extends CanonicalOutcomesAnnotation {
  readonly id: string;
  readonly conditionId?: string;
  readonly groupItemTitle?: string | null;
  /** stringified-JSON 数组：`'["Yes", "No"]'`。 */
  readonly outcomes?: string | null;
  /** stringified-JSON 数组：`'["<tokenId>", "<tokenId>"]'`（77 位大整数字符串）。 */
  readonly clobTokenIds?: string | null;
  /** stringified-JSON 数组：`'["0.5795", "0.4205"]'`。 */
  readonly outcomePrices?: string | null;
  readonly closed?: boolean;
  /**
   * 该腿是否上架/激活。**与 `closed` 正交**：已结算腿 `active:true`+`closed:true`（World Cup 淘汰候选），
   * 而 negRisk 事件预留的**未激活占位槽**（`App A`…`Other`，price 0.5、vol 0）= `active:false`+`closed:false`。
   * 官网只显 `active:true` 的腿；ACL 据此丢弃占位槽（见 `mapGammaMarket`）。
   */
  readonly active?: boolean;
  /**
   * 体育/电竞赛盘的市场语义枚举（Gamma `sportsMarketType`）——`moneyline`（决胜方 Match Winner）/
   * `child_moneyline`（分局 Game N Winner）/ `totals`（O/U）/ `map_handicap`（让分）/ 各类 prop。
   * 普通预测盘无此字段（缺省 null）。**game 卡只投影 `moneyline` 那个 market**（ADR-0078 D4）——多-market
   * 赛事（esports 常 20~50 个）里靠它精确定位决胜盘，「首个 2-队盘」会错选 child_moneyline。
   */
  readonly sportsMarketType?: string | null;
  /**
   * 让分 / 大小分的**线值**（`spreads` 恒负 `-1.5`/`-2.5`…、`totals` 为总分线 `9.5`、
   * `tennis_match_totals` 为全场总局数 `21.5`）；moneyline 与普通盘无（缺省 null）。
   *
   * ⚠️ **不是 `market.spread`**——那是买卖价差（findings/r1 §3 的坑）。
   */
  readonly line?: number | string | null;
  /**
   * 主线选取的三级排序键（PRD C1：`competitive` 降序 → `volumeNum` → `liquidityNum`）。
   *
   * `competitive` 是 gamma 每条 market 上的 0~1 标量（官方无文档；findings/r3 逐位对拍官网选中项
   * 96.2%）。三者**只对「同 event 同 `sportsMarketType` 有多条候选」的赛盘有意义** ⇒ 线格式
   * **只下发给 `sportsMarketType` 非 null 的 market**（PRD B3；无条件下发 +14.4% 字节、条件下发 +4.0%），
   * ACL 也照同一条件读（`mapGammaMarket`）——否则「浏览面复原不出、详情页直连有」会变成一处静默不一致。
   */
  readonly competitive?: number | string | null;
  readonly volumeNum?: number | string | null;
  readonly liquidityNum?: number | string | null;
}

/**
 * Gamma event 的 `tags[]` 条目（crypto facet 侧栏的真实数据源，findings/02 坐实）。
 * event 直带 `tags[]`（slug 数组）——cadence（`1H`/`5M`/…）、coin（`bitcoin`/…）、
 * market-type（`up-or-down`/`multi-strikes`/…）全在此，**非** title 正则 / hardcode。
 * ℹ️ 裸 gamma event **确带** `seriesSlug`（如 `"btc-up-or-down-5m"`，findings/03 实测坐实）——滚动系列
 * collapse 用它作分组键（比 coin tag 稳）。cadence 仍走 `tags[]`（不依赖 series.recurrence 富化）。
 * `slug` 是过滤真相源；`label` 仅调试可读，映射层不采信（label 由壳 curated）。
 */
export interface GammaTagDto {
  readonly id?: string;
  readonly slug?: string | null;
  readonly label?: string | null;
}

/**
 * event 所属的**系列**（Gamma 内嵌 `series[]` 的一项）——评论流归属的原料（ADR-0088 D2）。
 *
 * 🔴 **`id` 是数字 id 的字符串形态**（实测 `"10158"`）：上游 `/comments` 的 `parent_entity_id` 只认数字，
 * 不认 slug ⇒ 这里的 `id` 是唯一能挂上评论流的键，`seriesSlug`（另一条路来的）挂不上。
 * **只声明用得上的两个字段**（该对象另有 `slug`/`title`/`recurrence` 等，评论流不消费）。
 */
export interface GammaSeriesDto {
  readonly id: string;
  /** 整条系列的评论数（= 官网详情页 `Comments (2,227)` 那个数，逐条对上，findings/03 §5）。 */
  readonly commentCount?: number | null;
}

/**
 * Gamma event `teams[]` 的一条（体育/电竞赛事双方；普通预测盘无该字段）。
 *
 * **只声明用得上的 4 个**（实测上游每队 10~12 键）：`ordering` 不取——ADR-0078 D3 明文不假设
 * home/away，两侧顺序保 gamma token 顺序；`record` 实测恒 `"0-0"`；`league` / `id` / `providerId` /
 * 时间戳无消费者。判官 = 官网实测 + docs.polymarket.com（PRD D6）。
 *
 * ⚠️ **`abbreviation` 刻意不取**：它是小写代号不是展示短名（实测 `"tl1"` / `"9ine"` / `"svitoli"`），
 * 官网从不印它——PRD D2「按钮印 gamma `abbreviation`」照字面实现会在按钮上印出 `svitoli`。展示短名
 * 走 `alias`（票 02 曾按 PRD 字面下发 `abbreviation`，本票据官网实测换掉）。
 *
 * ⚠️ 只声明消费字段**同时**就是线格式的裁剪清单：本类型加字段而 `shapeTeamDto` 忘了映射 = 编译红
 * （`TeamWireGate`）。
 */
export interface GammaTeamDto {
  /** 队名——与 moneyline outcome 字符串实测逐字相同（PRD D7 的对齐键）。 */
  readonly name?: string | null;
  /**
   * **展示用短名**（网球 `"E. Svitolina"`，`name` 是 `"Elina Svitolina"`）；电竞队实测恒 null。
   * 官网紧凑卡的队名行与按钮印的就是 `alias ?? name`（实测），故这一项要下发。
   */
  readonly alias?: string | null;
  readonly logo?: string | null;
  /** 队品牌色 hex（如 `"#134F89"`）——**数据不是设计**，运行时值。 */
  readonly color?: string | null;
  /**
   * 战绩串（NFL `"8-9-0"` / MLB `"61-53"`）——**无契约的展示串**，原样透传。
   * ⚠️ 上游对没有战绩概念的项目（电竞 / 网球）填的是 `"0-0"` / `"0-0-0"` 占位，**语义等同于没有**，
   * 归一化在 domain（`normalizeTeamRecord`）。
   */
  readonly record?: string | null;
}

export interface GammaEventDto {
  readonly id: string;
  readonly slug: string;
  readonly title?: string;
  readonly image?: string | null;
  readonly icon?: string | null;
  readonly endDate?: string | null;
  /** 累计成交额（USDC，全周期）。 */
  readonly volume?: number | string | null;
  readonly volume24hr?: number | string | null;
  readonly liquidity?: number | string | null;
  readonly negRisk?: boolean;
  /** public-search event 级生命周期字段。`closed` 是结算判据，不能用 `ended` 代替。 */
  readonly closed?: boolean;
  /** public-search 的新事件标记。 */
  readonly new?: boolean;
  /** public-search 的创建时间，用于 Newest 排序的稳定回落。 */
  readonly createdAt?: string | null;
  /** 分类 / cadence / coin / market-type facet 的结构化来源（crypto surface，findings/02）。 */
  readonly tags?: readonly GammaTagDto[] | null;
  /**
   * **派生子 event 的父 event id**（`number`，主行恒空 / 兄弟衍生行恒非空，findings/g9 §1 实测 14/14
   * 等于父行自己的 `id`）——足球跨 event 归组的 join key（票 06）。
   *
   * 🔴 **不是 `gameId`**：`-total-corners` / `-player-props` 这类兄弟的 `gameId` 为空，`parentEventId`
   * 全带；且它本来就在 DTO 上，不需要为归组另加字段。
   *
   * ⚠️ **服务端自用、不上浏览线格式**（在 `BrowseWireDroppedKeys` 豁免名单里）：归组在 BFF 完成，
   * 壳拿到的是已经合并好的 `markets`。
   */
  readonly parentEventId?: number | null;
  /** 滚动系列身份（如 `"btc-up-or-down-5m"`）——滚动 cadence collapse 的分组键（findings/03）。 */
  readonly seriesSlug?: string | null;
  /**
   * 该 event 所属系列（评论流归属，ADR-0088 D2）。**是数组**（实测 100 条活跃 event 长度分布
   * `{1:66, 0:34}`、无 >1）——**别把「至多一个」写成不变量**，取 `[0]`。
   * ⚠️ 与 `seriesSlug` 不是一回事：那个只有 slug、挂不上 `/comments`（只认数字 id）。
   */
  readonly series?: readonly GammaSeriesDto[] | null;
  /** 该 event 自己的评论数（**窗级**——滚动系列的每个新窗恒 0，别拿它当归属判据）。 */
  readonly commentCount?: number | null;
  /**
   * 体育/电竞赛事的 live 三字段（RECON-sports-esports-live）——普通预测盘无（缺省）。
   * `live` = Gamma 一等 live 布尔；`ended` = 已结束；`startTime` = 开赛时刻 ISO。live 判据须叠时间窗剔僵尸
   * （`live=true` 集混 stale/预开赛），见 domain `isLiveGame`（ADR-0078 D5）。
   */
  readonly live?: boolean;
  readonly ended?: boolean;
  readonly startTime?: string | null;
  /** 赛事双方队伍资料（队标 / 队色 / 短名的唯一来源）；普通盘无。 */
  readonly teams?: readonly GammaTeamDto[] | null;
  /**
   * 当前比分 —— **无契约的展示串、按 sport 异构**（gamma 文档不描述其格式；实测 esports
   * `"000-000|2-1|Bo3"`、mlb `"0-0"`、网球 `"6-2, 5-7, 0-4"`）。ACL 原样透传，解析在 domain 白名单
   * （PRD D8：未命中的形态整列不渲，绝不通用猜解）。
   */
  readonly score?: string | null;
  /** 赛程进度串（实测 esports `"3/3"`、mlb `"Top 1st"`、网球 `"S3"`）——同 `score`，原样透传。 */
  readonly period?: string | null;
  readonly markets?: readonly GammaMarketDto[];
}

/**
 * Gamma `GET /events/keyset` 的响应**信封**——游标端点自有形状：事件在 `events` 里（不是裸数组），
 * 游标在 `next_cursor`（⚠️ 请求参名却是 `after_cursor`）。事件对象本身与 `/events` **逐字段同形**
 * （票 07 同参实测：两端点键集差异为空、前 100 条逐位相同）⇒ 拆完信封直喂 `mapGammaEvent`。
 *
 * 住这里而不是某个 fetcher 里：两条取数路径（facet 面的游标翻页、Trending 的单页）共用同一个上游契约，
 * 抄第二份就会有一份先漂。
 */
export interface EventsKeysetResponse {
  readonly events?: readonly GammaEventDto[];
  readonly next_cursor?: string | null;
}

/**
 * Gamma `GET /markets?clob_token_ids=…` 的**挂单富化子集**（Orders tab 用）。
 *
 * CLOB `getOpenOrders` 只给 conditionId + tokenId，市场标题 / 缩略图 / 上下文全无 ⇒ 按 token 反查
 * markets 补齐（实测字段：`question` = 市场标题、`image`/`icon` = 缩略图、`events[0].title` = 父事件
 * 标题做副标题）。**只声明用得上的字段**（该端点返 80+ 字段，其余与富化无关）。判官 = 实测 + Gamma。
 */
export interface GammaMarketMetaDto {
  readonly conditionId?: string | null;
  /** 市场问题（= 挂单行主标题）。 */
  readonly question?: string | null;
  readonly slug?: string | null;
  readonly image?: string | null;
  readonly icon?: string | null;
  /** 多结果事件里的候选名（如 "Abiy Ahmed"）。 */
  readonly groupItemTitle?: string | null;
  /** 父事件（取首个）；`title` 做副标题、`image`/`icon` 兜底缩略图。 */
  readonly events?: readonly GammaMarketEventDto[] | null;
}

/** 父事件的富化子集（挂单副标题 + 缩略图兜底源）。 */
export interface GammaMarketEventDto {
  readonly title?: string | null;
  readonly slug?: string | null;
  readonly image?: string | null;
  readonly icon?: string | null;
}

/**
 * Gamma `GET /comments` 的**原始**响应行（ADR-0088 / findings/01 §3）——**上游契约**，与我们回给壳的
 * `commentDto.ts` 是两条不同的线（那条是裁完之后的）。响应是**裸数组**（无信封、无游标）。
 *
 * 🔴 **声明了就必须被 `shapeCommentDto` 处置**（映射或进显式豁免名单）——闸在 `fetchComments.ts`。
 * 只声明**线上真下发**的字段：文档写了但本次全部样本未下发的（`profileImageOptimized` / `isMod` /
 * `isCreator` / `Reaction.icon`）不进来，进来只会给闸添一批永远为空的豁免项。
 */
export interface GammaCommentDto {
  readonly id: string;
  /** 🔴 纯 GIF 评论时为 `null`（实测 100 条里 2 条）。 */
  readonly body?: string | null;
  /** `"Event"` / `"Series"`（大小写敏感，且被上游校验）。 */
  readonly parentEntityType?: string | null;
  readonly parentEntityID?: number | null;
  /** `null` = 根评论；非 null = 回复。**实测严格一层**，且回复的父一定在同一页里。 */
  readonly parentCommentID?: string | null;
  /** 作者 EOA（= `profile.baseAddress`）。 */
  readonly userAddress?: string | null;
  /** 被回复者地址（回复行才有）。 */
  readonly replyAddress?: string | null;
  readonly createdAt: string;
  readonly updatedAt?: string | null;
  readonly profile?: GammaCommentProfileDto | null;
  /**
   * 🔴 **全量展开且关不掉**（6 个猜过的开关参数全被上游静默吞）——updown `Most liked` 首屏实测
   * 145,980 B gzip 换 6 条。BFF 吃进内存去重成 `likeCount` 后**整个丢掉**，不上线。
   */
  readonly reactions?: readonly GammaReactionDto[] | null;
  /**
   * 上游赞数。🔴 **官网 UI 从未读过它**，我们同样不印（ADR-0088 D4）：它含刷赞行（单条最坏 25 → 1）、
   * **可为负**（线上真见 `-1`）、还会小于 `reactions.length` ⇒ **禁写「`reactionCount ≥ 去重数`」不变量**。
   * 仍声明它是因为**排序取的就是它的序**（`order=reactionCount`）——上游排、我们不重排。
   */
  readonly reactionCount?: number | null;
  readonly reportCount?: number | null;
  /** 🔴 **OpenAPI schema 里没有这个字段**，线上真下发；无附件时为 `null` 而不是 `[]`。 */
  readonly media?: readonly GammaCommentMediaDto[] | null;
}

/** 作者档案（findings/01 §3 `CommentProfile`）。 */
export interface GammaCommentProfileDto {
  readonly name?: string | null;
  readonly pseudonym?: string | null;
  /** 展示名的唯一判据（`false` 时 `name` 是系统占位串）。 */
  readonly displayUsernamePublic?: boolean | null;
  readonly bio?: string | null;
  /** 代理钱包——持仓身份 + 赞数去重认的都是它。 */
  readonly proxyWallet?: string | null;
  /** EOA。⚠️ 与 `proxyWallet` **不可互换**（`/comments/user_address/` 只认这个）。 */
  readonly baseAddress?: string | null;
  readonly profileImage?: string | null;
  /** 仅 `get_positions=true` 时下发。 */
  readonly positions?: readonly GammaCommentPositionDto[] | null;
}

/** 作者在该 parent 实体子树上的一条持仓。`positionSize` = 6 位小数的整数原始值字符串。 */
export interface GammaCommentPositionDto {
  readonly tokenId: string;
  readonly positionSize: string;
}

/** 一条 reaction。实测 2367 条 `reactionType` 全是 `"HEART"`（单一表情）。 */
export interface GammaReactionDto {
  readonly id?: string | null;
  readonly commentID?: string | null;
  readonly reactionType?: string | null;
  readonly userAddress?: string | null;
  /** 去重认的是这里的 `proxyWallet`（实测恒小写 841/841，仍按仓内口径小写比较兜底）。 */
  readonly profile?: { readonly proxyWallet?: string | null } | null;
}

/** giphy 附件（文档未成文）。 */
export interface GammaCommentMediaDto {
  readonly id?: string | null;
  readonly commentID?: string | null;
  readonly provider?: string | null;
  readonly providerMediaId?: string | null;
  readonly url: string;
  readonly mediaType?: string | null;
  readonly altText?: string | null;
  readonly createdAt?: string | null;
}
