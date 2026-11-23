/**
 * dataApiDto — Polymarket Data API `GET /positions` / `GET /activity` / `GET /holders` / `GET /trades`
 * 的原始线格式类型（外部契约，仅 infrastructure 可见）。
 *
 * 判官 = docs.polymarket.com **+ 实测**：官方 OpenAPI 对这两个面的关键字段是**裸类型零描述**
 * （`cashPnl` / `curPrice` / `avgPrice` / `percentPnl` 的语义、每种 activity type 填哪些字段，全未写明）
 * ⇒ 唯一判据是 `.scratch/prediction-my-predictions/FINDINGS-data-api-semantics.md`。
 *
 * 🔴 三条不可忘的实测事实（全部反直觉，详见 FINDINGS）：
 * 1. **`proxyWallet` 是查询参数 `user` 的纯回显、不是事实**——连「这地址是个 proxy」都不保证
 *    （vitalik 的纯 EOA 也被回显成 `proxyWallet`）⇒ 防腐边界一律改名 `PredictionAccount`，下游永不见此字段。
 * 2. **全部数值线上是 JSON float**（`size: 752893.0286`）⇒ 边界 `safeBN` 归一为 BigNumber。
 * 3. **`isCombo` 文档有、真实响应里 absent**（2000/2000 行无此 key）⇒ 不得声明/读取。
 *    反向：**`eventId` 响应里有、spec 没列** ⇒ 本 DTO 按实测声明它。
 */

/** `GET /positions` 的一行 = **一个 outcome token 上的持仓**（per-token，非 per-market）。 */
export interface DataApiPositionDto {
  /** ⚠️ **查询参数的纯回显、非事实**——见文件头 §1。mapper 丢弃，绝不泄漏给下游。 */
  readonly proxyWallet?: string | null;
  /** ERC1155 token id（= `clobTokenId`，77 位大整数字符串）。identity。 */
  readonly asset?: string | null;
  readonly conditionId?: string | null;
  /** 当前持有份额。⚠️ **≠ `totalBought`**（卖出后 `size < totalBought`，实测 23/500 行）。 */
  readonly size?: number | string | null;
  /** ⚠️ **4dp 展示值，禁用于反算成本**（实测 346/500 行 `size × avgPrice ≠ initialValue`）。 */
  readonly avgPrice?: number | string | null;
  /** **权威成本**（`avgPrice × size` 不是）。 */
  readonly initialValue?: number | string | null;
  /** 实测 `≡ size × curPrice`（0/500 违反）。 */
  readonly currentValue?: number | string | null;
  /** 实测 `≡ currentValue − initialValue`（0/500 违反）⇒ **纯未实现盈亏**，不含已实现。 */
  readonly cashPnl?: number | string | null;
  /** 🔴 **单位是「百分数」不是分数**：`-0.9228` 意即 **-0.9228%**（实测 `≡ 100 × cashPnl ÷ initialValue`）。 */
  readonly percentPnl?: number | string | null;
  /** 累计买入份额（≠ `size`）。 */
  readonly totalBought?: number | string | null;
  readonly realizedPnl?: number | string | null;
  /** ⚠️ 与 `percentPnl` **是不同的量**（实测 213/500 行不等）；同样是百分数单位。 */
  readonly percentRealizedPnl?: number | string | null;
  /**
   * 标记价。**两种语义共用一个字段名**（实测，FINDINGS §2 + §7）：
   * - 未结算行 = **裸盘口中价**（6/6 命中 CLOB `/midpoint`、0/6 命中 `/last-trade-price`）；
   * - `redeemable` 行 = **结算价**，钉死 `1`（赢）/ `0`（输）——此时盘口已拆（`/midpoint` 返 404）。
   *
   * 两种语义下都**禁止拿 WS 成交帧本地重算市值**；实时性走定时重拉。
   */
  readonly curPrice?: number | string | null;
  /** 已结算可兑付。实测**赢家（`curPrice=1`）/ 输家（`curPrice=0`）两侧都会为 true**。 */
  readonly redeemable?: boolean | null;
  /** Yes+No 可合回 USDC。读端不消费。⚠️ **与 `redeemable` 不互斥**（实测 25/3997 行同真）。 */
  readonly mergeable?: boolean | null;
  readonly title?: string | null;
  readonly slug?: string | null;
  /** ⚠️ **空串占实测 23%**（113/500）⇒ 缩略图必须兜底，不能假设有图。 */
  readonly icon?: string | null;
  /** ⚠️ spec 没列、实测有——事件详情页的跳转 key 之一。 */
  readonly eventId?: string | null;
  readonly eventSlug?: string | null;
  /** ⚠️ **任意字符串**（实测含 `Over`/`Under`/队名）⇒ **禁从 label 猜 Yes/No 配色**。 */
  readonly outcome?: string | null;
  readonly outcomeIndex?: number | string | null;
  readonly oppositeOutcome?: string | null;
  readonly endDate?: string | null;
  readonly negativeRisk?: boolean | null;
}

/**
 * `GET /activity` 的一行。🔴 **字段形状按 `type` 极不均质**（官方未写明，以下为实测 FINDINGS §4）：
 * - `TRADE` — 唯一字段齐全（`price`/`side`/`outcome`/`asset` 俱全）。
 * - `REDEEM`/`MERGE` — **无 `outcome`/`price`/`asset`**（只有 `conditionId` + `outcomeIndex`）。
 *   `REDEEM` 可 `size`=`usdcSize`=**0**（输家侧兑付 $0，**合法行非脏数据**，实测 18/153）。
 * - `REWARD`/`MAKER_REBATE`/`TAKER_REBATE` — **连 `title`/`conditionId` 都没有** ⇒ 账户级入账、无市场。
 *
 * ⇒ 除 `type` / `timestamp` 外**每个字段都可能缺**，故全部 optional——这不是防御性编程，是实测的形状。
 */
export interface DataApiActivityDto {
  /** ⚠️ 同 position：查询参数的纯回显、非事实。mapper 丢弃。 */
  readonly proxyWallet?: string | null;
  /**
   * 活动类型。**刻意是 `string` 而不是 12 个值的联合**——这不是偷懒，是不变量：
   * 收窄成联合会诱导下游 `switch` 到穷尽，而**新增/未知 type 必须落兜底行而不是炸页**
   * （`PredictionActivity.shape` 的判据是「有哪些字段」不是「是哪个 type」）。
   *
   * 已知 12 种（服务端校验：`type=BOGUS_TYPE` → 400）：
   * `TRADE`/`REDEEM`/`MERGE`/`SPLIT`/`CONVERSION`/`REWARD`/`MAKER_REBATE`/`TAKER_REBATE`/
   * `YIELD`/`REFERRAL_REWARD`/`DEPOSIT`/`WITHDRAWAL`。
   * ⚠️ **不是所有值都有样本**（FINDINGS §4）：`SPLIT`/`CONVERSION`/`YIELD`/`REFERRAL_REWARD`
   * enum 合法但 **0 样本**、`DEPOSIT`/`WITHDRAWAL` **30+ 地址扫描 0 命中**
   * ⇒ **不为没见过的形状写排版**，走通用兜底行。
   */
  readonly type?: string | null;
  /** Unix 秒。 */
  readonly timestamp?: number | string | null;
  readonly conditionId?: string | null;
  /** 份额。`REDEEM` 输家侧实测为 0（合法）。 */
  readonly size?: number | string | null;
  /** USDC 金额。 */
  readonly usdcSize?: number | string | null;
  /** ⚠️ **仅 `TRADE` 有**；`REDEEM`/`MERGE`/`REWARD` 侧缺失——缺 ≠ 0，须区分（`safeBNNullable`）。 */
  readonly price?: number | string | null;
  /** ⚠️ **仅 `TRADE` 有**（`BUY`/`SELL`）。 */
  readonly side?: string | null;
  /** ⚠️ **仅 `TRADE` 有**——`REDEEM`/`MERGE` 无从显示 Yes/No。 */
  readonly asset?: string | null;
  readonly outcome?: string | null;
  readonly outcomeIndex?: number | string | null;
  /** ⚠️ `REWARD`/`*_REBATE` **连这个都没有** ⇒ 那些行无市场可显示。 */
  readonly title?: string | null;
  readonly slug?: string | null;
  readonly icon?: string | null;
  readonly eventSlug?: string | null;
  readonly transactionHash?: string | null;
}

/**
 * `GET /holders` 的一行 = **一个 outcome token 上的一位持有者**。
 *
 * 🔴 **只声明消费字段**——实测下发 11 个，这里只留 6 个。裁掉的五个各有理由，别「顺手补全」：
 * `asset`（**恒等于**所在组的 `token`，721/721 零例不符 ⇒ 纯冗余）· `profileImageOptimized`
 * （721/721 **全空**，死字段）· `bio`（不展示）· `verified`（**文档 schema 里根本没有**，且样本
 * 全 `false` ⇒ 渲染路径无法验证、闸恒绿）· `outcomeIndex`（🔴 定侧只认 `token`，禁 index）。
 * **只声明消费字段才挡得住上游漂移。**
 */
export interface DataApiHolderDto {
  /** `0x` + 40 hex，小写。**唯一可靠身份**（此处非查询参数回显，与 `/positions` 那条不同）。 */
  readonly proxyWallet?: string | null;
  /**
   * 用户自填名。⚠️ **自由文本**：可为空串（61/721）、可为 `0x<40hex>-<13位ts>` 机器占位串
   * （67 例且 `displayUsernamePublic === true`）、实测还有一例 41 字符畸形伪地址
   * ⇒ **别拿它做地址解析/校验**。判别式见 `domain/value-objects/profileDisplayName`。
   */
  readonly name?: string | null;
  /** 系统生成假名（`Fearless-Razor`）；可为空串（68/721）。 */
  readonly pseudonym?: string | null;
  readonly displayUsernamePublic?: boolean | null;
  /** S3 URL；⚠️ **579/721 是空串**（80%）⇒ ACL 归一成 `null`，兜底是常态。 */
  readonly profileImage?: string | null;
  /**
   * 持有份额。🔴 **JSON 类型在 int / float 间摇摆**（613 float + 108 int，整数值时不带小数点）
   * ⇒ 边界 `safeBN` 归一，不吃 `number` 中转。**绝不 ÷1e6**——见 `mapHolder`。
   */
  readonly amount?: number | string | null;
}

/**
 * `GET /holders` 的顶层一项 = **按 outcome token 分组**的一组榜。
 *
 * ⚠️ **组数不恒为 2、组序不可依赖**：结算后赢家赎回衰减会让整组消失（实测 7d 前的窗口只剩输家那组）；
 * 多 market 请求时组序既不按 market 交错也不按请求序。⇒ 下游只许拿 `token` join。
 */
export interface DataApiHolderGroupDto {
  /** clobTokenId 十进制串。 */
  readonly token?: string | null;
  /** ⚠️ 上游**从不**下发 `holders: []`——「该侧没人」表现为整组被省略。 */
  readonly holders?: readonly DataApiHolderDto[] | null;
}

/**
 * `GET /trades?eventId=…&takerOnly=false` 的一行（ADR-0090）。
 *
 * 与账户级 `/activity` DTO 分开：这里每行都是 event-scoped 成交参与者记录，同一 transaction 可有多行。
 * 外部契约全部 optional，完整性与金融合法性统一由 `mapEventTrade` fail closed。
 */
export interface DataApiEventTradeDto {
  readonly proxyWallet?: string | null;
  readonly side?: string | null;
  readonly asset?: string | null;
  readonly size?: number | string | null;
  readonly price?: number | string | null;
  /** Unix 秒。 */
  readonly timestamp?: number | string | null;
  readonly title?: string | null;
  readonly outcome?: string | null;
  readonly name?: string | null;
  readonly pseudonym?: string | null;
  readonly profileImage?: string | null;
  readonly profileImageOptimized?: string | null;
  readonly transactionHash?: string | null;
}
