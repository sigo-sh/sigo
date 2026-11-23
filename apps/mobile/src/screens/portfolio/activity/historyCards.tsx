// History 屏卡片组件（mobile-history）—— 渲染 @sigla/portfolio 活动视图模型行（壳只渲染，ADR-0049）。
// 各 tab 一种卡：表头（market · 方向 / 时间，右侧状态或读数）+ 单列 KV。视觉照 mockup screen-history.jsx：
// 填充面 + hair 分隔线（首行无线），值取内核已格式化字符串（不在此做任何金融算术/格式化）。
// Hide Balances（ADR-0137，SIGLA-1278）：TradeCard 的 Closed PnL / Trade Value / Fee、FundingCard 的
// Payment、InterestCard 的 Interest earned、TransferCard 的 Account Value Change / Fee 遮罩且方向色
// 中性化；`--` 占位（TransferCard.feeValue === null）不遮。OrderHistoryCard / TwapHistoryCard 不含
// 账户余额投影，不在辖域内（Order Value 是名义值，非余额）。
import type { ReactNode } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type {
  AccountOrderValue,
  PortfolioFundingActivityRow,
  PortfolioInterestActivityRow,
  PortfolioOrderHistoryActivityRow,
  PortfolioTradeActivityRow,
  PortfolioTransferActionToken,
  PortfolioTransferActivityRow,
  PortfolioTransferLocation,
  PortfolioTwapHistoryActivityRow,
  PortfolioTwapHistoryStatus,
} from "@sigla/portfolio";
import { orderStatusLabel } from "@sigla/portfolio/shell";
import { useHideBalances } from "@sigla/trade-settings";

import { platformRuntime } from "../../../boot/platformRuntime";
import { maskBalance } from "../../../platform/format/maskPnl";
import { trendTone, type Trend } from "../../../platform/format/signedTone";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Icon,
  Row,
  SignedText,
  Skeleton,
  SkeletonList,
  skeletonSlotKeys,
  toneClass,
} from "../../../ui";

/** 缺失值占位符（与内核 `DASH` 同字面量；壳只渲染，不解释「为什么缺」）。 */
const DASH = "--";

/** 行外壳：首行无分隔线，其余 hair 顶边（照 mockup borderTop hair）。 */
function CardShell({ first, children }: { first: boolean; children: ReactNode }) {
  return <View className={`px-0.5 py-3.5 ${first ? "" : "border-t border-hair"}`}>{children}</View>;
}

/** Order History 状态色：Filled / Partially Filled=涨色，Open=常规前景色，其余（Canceled/Rejected 等）弱化。 */
function orderStatusClass(status: PortfolioOrderHistoryActivityRow["status"]): string {
  if (status === "Filled" || status === "Partially Filled") return toneClass("long");
  if (status === "Open") return toneClass(undefined);
  return toneClass("neutral");
}

const FIELD_SLOT_KEYS = skeletonSlotKeys("history-field", 8);

/**
 * 右上插槽形态：两行读数（上金额下小字标签：PnL、资金费、转账金额）/ 纯文字状态（SIGLA-830 起
 * Order History、SIGLA-834 起 TWAP History 的彩色状态文字，徽标已退役）。
 */
type HistoryCardRight = "none" | "stack" | "text";

/**
 * 卡片骨架（SIGLA-643）—— 逐块对着上面各卡排：同一个 `CardShell` 行盒（`px-0.5 py-3.5` + 非首行 hair
 * 顶边）、`mb-2.5` 卡头（30pt 币圆 + 两行标题）、`w-1/2` 的 2 列字段格、`mt-1.5` 页脚。
 *
 * 各 tab 的卡形状不同（字段个数 / 有没有币圆 / 右上是徽标还是读数 / 有没有页脚），故这些都是入参：
 * 拿同一种骨架去铺所有 tab 就会在切 tab 时跳版。
 *
 * 🔴 每一格的高度**由与就绪态同字号/字重的透明文字撑**，不写死 `h-*`：卡片是重复列表，
 * 每格差一两 pt 就会沿列表累积成末尾几张卡明显错位（markets 那条实测过 0.75pt/行 × 10 行）。
 */
export interface HistoryCardShape {
  /** 字段格数（`layout: "grid"` 是 2 列格数，`"kv"` 是单列行数；0 = 无字段区，如利息）。 */
  readonly fields: number;
  readonly hasIcon?: boolean;
  readonly right?: HistoryCardRight;
  readonly hasFooter?: boolean;
  /** 末格独占整行（`layout: "grid"` 专用，订单历史旧卡的「触发条件」曾是 `wide` 格）。 */
  readonly wideLast?: boolean;
  /**
   * 字段区排版：`"grid"`（默认）= 2 列 `FieldGrid`；`"kv"` = 单列 label/value 行
   * （SIGLA-830 起 Order History 照 mockup 改用的 KV 列表形状）。
   */
  readonly layout?: "grid" | "kv";
}

export function HistoryCardSkeleton({
  first,
  fields,
  hasIcon = true,
  right = "none",
  hasFooter = true,
  wideLast = false,
  layout = "grid",
}: HistoryCardShape & { first: boolean }) {
  return (
    <CardShell first={first}>
      <View className="mb-2.5 flex-row items-center justify-between gap-2.5">
        <View className="min-w-0 flex-row items-center gap-2.5">
          {hasIcon ? <Skeleton className="h-[30px] w-[30px] rounded-full" /> : null}
          <View className="min-w-0">
            <Skeleton className="w-28 rounded-xs">
              <Text className="text-body font-bold text-transparent">—</Text>
            </Skeleton>
            <Skeleton className="mt-px w-16 rounded-xs">
              <Text className="text-label font-semibold text-transparent">—</Text>
            </Skeleton>
          </View>
        </View>
        {right === "text" ? (
          <Skeleton className="rounded-xs">
            <Text className="text-label font-semibold text-transparent">—</Text>
          </Skeleton>
        ) : null}
        {right === "stack" ? (
          <View className="items-end">
            <Skeleton className="w-14 rounded-xs">
              <Text className="text-body font-bold text-transparent">—</Text>
            </Skeleton>
            <Skeleton className="mt-0.5 w-16 rounded-xs">
              <Text className="text-caption font-semibold text-transparent">—</Text>
            </Skeleton>
          </View>
        ) : null}
      </View>
      {fields > 0 && layout === "kv" ? (
        <View className="gap-1.5">
          {FIELD_SLOT_KEYS.slice(0, fields).map((slotKey) => (
            <View key={slotKey} className="flex-row items-baseline justify-between gap-3">
              <Skeleton className="w-20 rounded-xs">
                <Text className="text-label text-transparent">—</Text>
              </Skeleton>
              <Skeleton className="w-16 rounded-xs">
                <Text className="text-label font-medium text-transparent">—</Text>
              </Skeleton>
            </View>
          ))}
        </View>
      ) : null}
      {fields > 0 && layout === "grid" ? (
        <View className="flex-row flex-wrap">
          {FIELD_SLOT_KEYS.slice(0, fields).map((slotKey, index) => (
            <View
              key={slotKey}
              className={`mb-2.5 pr-3 ${wideLast && index === fields - 1 ? "w-full" : "w-1/2"}`}
            >
              <Skeleton className="mb-0.5 w-14 rounded-xs">
                <Text className="text-caption font-semibold text-transparent">—</Text>
              </Skeleton>
              <Skeleton className="w-20 rounded-xs">
                <Text className="text-label font-semibold text-transparent">—</Text>
              </Skeleton>
            </View>
          ))}
        </View>
      ) : null}
      {hasFooter ? (
        <View className="mt-1.5 flex-row items-center justify-between gap-2">
          <Skeleton className="w-24 rounded-xs">
            <Text className="font-normal text-caption text-transparent">—</Text>
          </Skeleton>
          <Skeleton className="w-16 rounded-xs">
            <Text className="font-normal text-caption text-transparent">—</Text>
          </Skeleton>
        </View>
      ) : null}
    </CardShell>
  );
}

/** 各 tab 的卡形状。**卡改形状只改这一处**，八个调用点不各写一份，否则改一张卡要翻三个文件。 */
export const HISTORY_CARD_SHAPE = {
  openOrder: { fields: 4 },
  // SIGLA-830：照 mockup 改单列 KV 形状——无币圆、右上纯文字状态、Order ID 并进字段区（不再走 Footer）。
  // fields=5 只是骨架的典型行数（Price/Size/Filled/Order Value/Order ID），Reduce Only 等可选行按需出现，
  // 骨架不追每行是否有值——同一形态铺满就够了。
  orderHistory: { fields: 5, hasIcon: false, right: "text", hasFooter: false, layout: "kv" },
  // SIGLA-831：照 mockup 改单列 KV 形状——无币圆、时间并进表头（不再走 Footer），
  // Role 从字段区去掉（只留作筛选轴）。fields=4：Price/Size/Trade Value/Fee。
  trade: { fields: 4, hasIcon: false, right: "stack", hasFooter: false, layout: "kv" },
  // SIGLA-832：照 mockup 改单列 KV 形状——无币圆、时间并进表头。Funding fields=2：Size/Rate；
  // Transfer fields=3：Source/Destination/Fee。Interest 仍只有左右两组读数。
  funding: { fields: 2, hasIcon: false, right: "stack", hasFooter: false, layout: "kv" },
  interest: { fields: 0, hasIcon: false, right: "stack", hasFooter: false },
  transfer: { fields: 3, hasIcon: false, right: "stack", hasFooter: false, layout: "kv" },
  // SIGLA-834：照 mockup 改单列 KV 形状——表头右侧纯文字状态，8 行 KV（Total / Executed Size ·
  // Average Price · Total Runtime · Trigger Price · Max/Min Price · Reduce Only · Randomize）。
  twapHistory: { fields: 8, hasIcon: false, right: "text", hasFooter: false, layout: "kv" },
  // Fill History 与 Trade History 同一张卡（`TradeCard`），骨架同形。
  twapFills: { fields: 4, hasIcon: false, right: "stack", hasFooter: false, layout: "kv" },
} as const satisfies Record<string, HistoryCardShape>;

/**
 * 一整屏卡片骨架（首卡无分隔线，与就绪态的 `first` 口径一致）。
 *
 * a11y 壳收在这里而不是留给调用点：色块只是量高度的尺子（还塞了透明的 `—`），一个都不该被
 * 读出来，加载态该说的话只有 `label` 那一句。让每个调用点自己记着包一层，漏一个就是读屏
 * 念一屏破折号——本票的 code review 正是这么抓到 History 四处漏包的。
 */
export function HistoryCardListSkeleton({
  label,
  testID,
  ...shape
}: HistoryCardShape & { label: string; testID?: string }) {
  return (
    <SkeletonList
      testID={testID}
      accessibilityLabel={label}
      count={4}
      renderItem={({ first }) => <HistoryCardSkeleton {...shape} first={first} />}
    />
  );
}

/**
 * Order Value 三态印字：触发市价单的订单额不可确定，印本地化 `Market`（同 web 表与 Open Orders 卡，
 * SIGLA-1118），与 Price 的 Market 一样弱化；无值印占位符。
 */
function orderHistoryValueText(cell: AccountOrderValue, marketLabel: string): string {
  switch (cell.kind) {
    case "value":
      return cell.value;
    case "market":
      return marketLabel;
    case "none":
      return DASH;
  }
}

/**
 * Order History 卡（SIGLA-830 照 mockup `screen-history.jsx` 重排，SIGLA-831 code review 顺带
 * 修正表头字段）：去掉币圆，表头改 `market · direction · type / time`——标题用来源市场的
 * canonical 展示名而非裸 `coin`，同 `TradeCard` 口径（SIGLA-517：跨 Perps / Spot / Outcomes 时
 * 同名基础资产的现货/永续行不能撞成一样的表头）+ 右侧彩色状态文字（不再是徽标），字段区改单列
 * KV 列表。
 *
 * 单位不再由内核拼进字符串——`Size (coin)` / `Filled Size (coin)` / `Order Value (quoteAsset)`
 * 的单位从 `row.coin` / `row.quoteAsset` 现取现拼本地化标签；数值走内核新发的 `*Value`
 * 无单位字段（`null` = 无值语义，不是嗅探 `"--"`/`"Market"` 字面量；Order Value 按
 * `orderValueCell.kind` 三态分支）。`price` 仍用旧字段
 * 直出——它本就无单位，`priceValue === null` 只作弱化判据，不重复解析数字。
 *
 * Reduce Only / Trigger Conditions / TP·SL 仅在有值时渲染整行（照 mockup，`&&` 短路）。
 */
export function OrderHistoryCard({
  row,
  first,
}: {
  row: PortfolioOrderHistoryActivityRow;
  first: boolean;
}) {
  const { t, i18n } = useLingui();
  const statusLabel = orderStatusLabel(row.status, i18n);
  const sizeLabel = i18n._(msg({ message: `Size (${ph({ coin: row.coin })})` }));
  const filledSizeLabel = i18n._(msg({ message: `Filled Size (${ph({ coin: row.coin })})` }));
  const orderValueLabel = i18n._(
    msg({ message: `Order Value (${ph({ quote: row.quoteAsset })})` }),
  );
  // 无单位数值 + 本地 DASH 占位无值（整仓 TP/SL 官方也印 `--`，SIGLA-1244）。
  const sizeText = row.sizeValue ?? DASH;
  const sizeDim = row.sizeValue === null;
  const orderValueText = orderHistoryValueText(
    row.orderValueCell,
    t({ message: "Market", context: "order-type" }),
  );

  return (
    <CardShell first={first}>
      <View className="mb-2.5 flex-row items-start justify-between gap-2.5">
        <View className="min-w-0">
          <View className="flex-row flex-wrap items-baseline gap-1">
            <Text className="text-body font-bold text-foreground" numberOfLines={1}>
              {row.market}
            </Text>
            <Text className={`text-label font-semibold ${toneClass(row.directionSide)}`}>
              {row.direction}
            </Text>
            <Text className="text-label text-text-3"> · {row.type}</Text>
          </View>
          <Text className="mt-0.5 text-caption tabular-nums text-text-3">{row.time}</Text>
        </View>
        <Text
          className={`shrink-0 pt-0.5 text-label font-semibold ${orderStatusClass(row.status)}`}
        >
          {statusLabel}
        </Text>
      </View>
      <View className="gap-1.5">
        <Row
          size="xs"
          mono={false}
          label={t`Price`}
          value={row.price}
          tone={row.priceValue === null ? "neutral" : undefined}
        />
        <Row
          size="xs"
          mono={false}
          label={sizeLabel}
          value={sizeText}
          tone={sizeDim ? "neutral" : undefined}
        />
        <Row
          size="xs"
          mono={false}
          label={filledSizeLabel}
          value={row.filledSizeValue ?? DASH}
          tone={row.filledSizeValue === null ? "neutral" : undefined}
        />
        <Row
          size="xs"
          mono={false}
          label={orderValueLabel}
          value={orderValueText}
          tone={row.orderValueCell.kind !== "value" ? "neutral" : undefined}
        />
        {row.reduceOnly === "Yes" ? (
          <Row size="xs" mono={false} label={t`Reduce Only`} value={t`Yes`} />
        ) : null}
        {row.triggerConditionValue !== null ? (
          <Row
            size="xs"
            mono={false}
            label={t`Trigger Conditions`}
            value={row.triggerConditionValue}
          />
        ) : null}
        {row.tpslValue !== null ? (
          <Row size="xs" mono={false} label={t`TP / SL`} value={row.tpslValue} />
        ) : null}
        <Row size="xs" mono={false} label={t`Order ID`} value={row.orderId} tone="neutral" />
      </View>
    </CardShell>
  );
}

async function openExplorerTx(hash: string, id: string): Promise<void> {
  const url = platformRuntime.network.getExplorerTxUrl(hash);
  try {
    await Linking.openURL(url);
  } catch (error) {
    console.error("[historyCards] 无法打开 Explorer tx 页", { error, id, url });
  }
}

/** 桥腿目的 / 源链 explorer 链接（SIGLA-1305）——`url` 已是完整地址，与 HL 自身 explorer 独立。 */
async function openBridgeExplorerTx(url: string, id: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch (error) {
    console.error("[historyCards] 无法打开桥腿 Explorer tx 页", { error, id, url });
  }
}

/**
 * Destination / Source 下方的桥腿 explorer 链接行（SIGLA-1305）：`send` 到 / 自 USDC 系统桥地址且
 * Across 已匹配到对应 nonce 时出现；未匹配（`bridgeExplorerTxUrl === null`）不渲染，不是空占位。
 */
function BridgeExplorerLink({ url, id }: { url: string; id: string }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <Pressable
      testID={`transfer-bridge-explorer-${id.replaceAll(":", "-")}`}
      accessibilityRole="link"
      accessibilityLabel={t`View bridge transaction`}
      onPress={() => void openBridgeExplorerTx(url, id)}
      className="flex-row items-center gap-1 py-0.5"
    >
      <Text className="text-label font-medium text-text-3">{t`View bridge transaction`}</Text>
      <Icon name="open-outline" size={11} color={colors.text3} />
    </Pressable>
  );
}

/**
 * 表头第二行的时间 + ↗（Trade / Deposits & Withdrawals 卡共用）：可链 explorer 时整行可点按，
 * 跳当前网络 tx 页（`networkConfig.getExplorerTxUrl`，同 `ChartRecentTradesView` 口径）；
 * 全 0 占位 hash 不可链，只印时间。
 */
function ExplorerTime({
  time,
  hash,
  hasExplorerLink,
  id,
  testID,
  accessibilityLabel,
}: {
  time: string;
  hash: string;
  hasExplorerLink: boolean;
  id: string;
  testID: string;
  accessibilityLabel: string;
}) {
  const colors = useThemeColors();
  const timeRow = (
    <View className="mt-0.5 flex-row items-center gap-1">
      <Text className="text-caption tabular-nums text-text-3">{time}</Text>
      {hasExplorerLink ? (
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Icon name="open-outline" size={11} color={colors.text3} />
        </View>
      ) : null}
    </View>
  );
  if (!hasExplorerLink) return timeRow;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel}
      onPress={() => void openExplorerTx(hash, id)}
    >
      {timeRow}
    </Pressable>
  );
}

/**
 * 右上读数：带符号着色金额 + 弱化单位（同一行）+ 下方小字标签（Payment / Account Value Change /
 * Interest earned）。`masked` 接 Hide Balances（ADR-0137）：遮值同时把方向色转中性，否则颜色仍把
 * 盈亏方向泄露出去（见 `maskPnl.ts` 顶部约束 ①）。
 */
function SignedAmount({
  value,
  unit,
  tone,
  label,
  masked = false,
}: {
  value: string;
  unit: string;
  tone: Trend;
  label: string;
  masked?: boolean;
}) {
  return (
    <View className="shrink-0 items-end">
      <View className="flex-row items-baseline gap-1">
        <SignedText tone={trendTone(tone)} text={value} masked={masked} />
        <Text className="text-caption text-text-3">{unit}</Text>
      </View>
      <Text className="mt-0.5 text-caption font-semibold text-text-3">{label}</Text>
    </View>
  );
}

/**
 * Trade History 卡（SIGLA-831 照 mockup `screen-history.jsx` 重排）：去掉币圆，表头改
 * `market · direction / time ↗`——标题用来源市场的 canonical 展示名而非裸 `coin`（同
 * `CardHeader` 的既有口径，SIGLA-517：跨 Perps / Spot / Outcomes 时同名基础资产的现货行
 * 与永续行不能撞成一样的表头）；时间并进表头、可链 explorer 时带外链图标（点按跳转当前网络
 * tx 页，`networkConfig.getExplorerTxUrl`，同 `ChartRecentTradesView` 口径）；右上按
 * `isClosing`（HL 原生 `closedPnl` ≠ 0，判定归内核）显示带符号着色的 Closed PnL，
 * 开仓成交显示 `--`。Role 从字段区去掉（SIGLA-831：只留作筛选轴，不进卡片）。
 *
 * 单位不进字符串值——`Size (coin)` / `Trade Value (quoteAsset)` / `Fee (feeAsset)` 的单位
 * 从内核发的 `row.coin` / `row.quoteAsset` / `row.feeAsset` 现取现拼本地化标签，值走内核
 * 新发的无单位 `*Value` 字段（同 SIGLA-830 对 Order History 卡的处理）。`price` 本就无单位，
 * 仍用旧字段直出。
 */
export function TradeCard({ row, first }: { row: PortfolioTradeActivityRow; first: boolean }) {
  const { t, i18n } = useLingui();
  const hideBalances = useHideBalances();
  const sizeLabel = i18n._(msg({ message: `Size (${ph({ coin: row.coin })})` }));
  const tradeValueLabel = i18n._(
    msg({ message: `Trade Value (${ph({ quote: row.quoteAsset })})` }),
  );
  const feeLabel = i18n._(msg({ message: `Fee (${ph({ asset: row.feeAsset })})` }));

  return (
    <CardShell first={first}>
      <View className="mb-2.5 flex-row items-start justify-between gap-2.5">
        <View className="min-w-0">
          <View className="flex-row flex-wrap items-baseline gap-1">
            <Text className="text-body font-bold text-foreground" numberOfLines={1}>
              {row.market}
            </Text>
            <Text className={`text-label font-semibold ${toneClass(row.directionSide)}`}>
              {row.direction}
            </Text>
          </View>
          <ExplorerTime
            time={row.time}
            hash={row.hash}
            hasExplorerLink={row.hasExplorerLink}
            id={row.id}
            testID={`trade-explorer-${row.id.replaceAll(":", "-")}`}
            accessibilityLabel={i18n._(
              msg({
                message: `View ${ph({ market: row.market })} trade at ${ph({ time: row.time })} on Hyperliquid Explorer`,
              }),
            )}
          />
        </View>
        <View className="items-end">
          {row.isClosing ? (
            <>
              <SignedText
                tone={trendTone(row.closedPnlTone)}
                text={row.closedPnl}
                masked={hideBalances}
              />
              <Text className="mt-0.5 text-caption font-semibold text-text-3">
                <Trans>Closed PnL</Trans>
              </Text>
            </>
          ) : (
            <Text className="pt-0.5 text-label tabular-nums text-text-3">{DASH}</Text>
          )}
        </View>
      </View>
      <View className="gap-1.5">
        <Row size="xs" mono={false} label={t`Price`} value={row.price} />
        <Row size="xs" mono={false} label={sizeLabel} value={row.sizeValue} />
        <Row
          size="xs"
          mono={false}
          label={tradeValueLabel}
          value={maskBalance(row.tradeValueValue, hideBalances)}
        />
        <Row
          size="xs"
          mono={false}
          label={feeLabel}
          value={maskBalance(row.feeValue, hideBalances)}
        />
      </View>
    </CardShell>
  );
}

/**
 * Funding History 卡（SIGLA-832 照 mockup `screen-history.jsx` 重排）：去掉币圆，表头
 * `market · Long/Short / time`（标题用 canonical 展示名，同 `TradeCard` 口径，SIGLA-517），
 * 右上带符号着色的 payment + `USDC`（资金费恒以 USDC 结算）+ `Payment` 小字；KV：Size (coin) / Rate。
 * 值走内核发的无单位 `sizeValue` / `paymentValue`，单位进本地化标签。
 */
export function FundingCard({ row, first }: { row: PortfolioFundingActivityRow; first: boolean }) {
  const { t, i18n } = useLingui();
  const hideBalances = useHideBalances();
  const sizeLabel = i18n._(msg({ message: `Size (${ph({ coin: row.coin })})` }));
  return (
    <CardShell first={first}>
      <View className="mb-2.5 flex-row items-start justify-between gap-2.5">
        <View className="min-w-0">
          <View className="flex-row flex-wrap items-baseline gap-1">
            <Text className="text-body font-bold text-foreground" numberOfLines={1}>
              {row.market}
            </Text>
            <Text
              className={`text-label font-semibold ${toneClass(
                row.positionSide === "Long" ? "long" : "short",
              )}`}
            >
              {row.positionSide}
            </Text>
          </View>
          <Text className="mt-0.5 text-caption tabular-nums text-text-3">{row.time}</Text>
        </View>
        <SignedAmount
          value={row.paymentValue}
          unit="USDC"
          tone={row.paymentTone}
          label={t`Payment`}
          masked={hideBalances}
        />
      </View>
      <View className="gap-1.5">
        <Row size="xs" mono={false} label={sizeLabel} value={row.sizeValue} />
        <Row size="xs" mono={false} label={t`Rate`} value={row.rate} />
      </View>
    </CardShell>
  );
}

/**
 * Interest 卡（SIGLA-832 照 mockup）：左 token + time，右带符号计提额 + token 单位 +
 * `Interest earned`。计提额以 `token` 计价（HL `userBorrowLendInterest.supply`），故单位取 `row.token`。
 */
export function InterestCard({
  row,
  first,
}: {
  row: PortfolioInterestActivityRow;
  first: boolean;
}) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();
  return (
    <CardShell first={first}>
      <View className="flex-row items-center justify-between gap-2.5">
        <View className="min-w-0">
          <Text className="text-body font-bold text-foreground">{row.token}</Text>
          <Text className="mt-0.5 text-caption tabular-nums text-text-3">{row.time}</Text>
        </View>
        <SignedAmount
          value={row.earnedValue}
          unit={row.token}
          tone={row.earnedTone}
          label={t`Interest earned`}
          masked={hideBalances}
        />
      </View>
    </CardShell>
  );
}

/**
 * Action / Source / Destination 的令牌→文案表（SIGLA-1286）：`@sigla/portfolio` 只发稳定令牌，
 * 不拼英文文案——本卡按令牌查表（同 TWAP 状态令牌 `TWAP_STATUS_PRESENTATION` 口径）。
 */
const TRANSFER_ACTION_LABEL: Readonly<Record<PortfolioTransferActionToken, MessageDescriptor>> = {
  deposit: msg`Deposit`,
  withdrawal: msg`Withdrawal`,
  welcomeBonus: msg`Initial Deposit`,
  send: msg({ message: "Send", context: "funds-action" }),
  transfer: msg`Transfer`,
  subAccountTransfer: msg`Sub-account Transfer`,
  vaultCreate: msg`Create Vault`,
  vaultDeposit: msg`Vault Deposit`,
  vaultWithdrawal: msg`Vault Withdrawal`,
  vaultDistribution: msg`Vault Distribution`,
  vaultCommission: msg`Vault Commission`,
  earnSupply: msg`Supply`,
  earnBorrow: msg`Borrow`,
  earnRepay: msg`Repay`,
  earnWithdraw: msg`Withdraw`,
  liquidation: msg`Liquidation`,
  hip3LiquidatorDeposit: msg`HIP-3 Liquidator Deposit`,
  hip3LiquidatorWithdraw: msg`HIP-3 Liquidator Withdrawal`,
  spotGenesis: msg`Genesis Distribution`,
  gasAuctionDeploy: msg`Deploy Gas Auction`,
  gasAuctionPriority: msg`Priority Gas Auction`,
  rewardsClaim: msg`Rewards Claim`,
  accountActivationGas: msg`Account Activation Gas`,
  dexAbstractionActivation: msg`Activate Dex Abstraction`,
};

const TRANSFER_LOCATION_LABEL: Readonly<Record<PortfolioTransferLocation, MessageDescriptor>> = {
  trading: msg`Trading Account`,
  hyperevm: msg`HyperEVM`,
  arbitrum: msg`Arbitrum`,
  ethereum: msg`Ethereum`,
  base: msg`Base`,
  polygon: msg`Polygon`,
  staking: msg`Staking`,
  earn: msg`Earn`,
};

/**
 * Deposits & Withdrawals 卡（SIGLA-832 照 mockup）：表头 `Action · Status / time ↗`——Pending
 * （`statusTone: "warn"`）用 warning 色、其余弱化；time 可链时点按跳当前网络 explorer tx 页。
 * 右上带符号着色的 Account Value Change + 资产单位（SIGLA-1286 起原生数量，不折美元）。
 * KV：Source / Destination / Fee (feeAsset)；`feeValue === null`（delta 不携带费用）印占位并弱化。
 */
export function TransferCard({
  row,
  first,
}: {
  row: PortfolioTransferActivityRow;
  first: boolean;
}) {
  const { t, i18n } = useLingui();
  const hideBalances = useHideBalances();
  const feeLabel = i18n._(msg({ message: `Fee (${ph({ asset: row.feeAsset })})` }));
  const actionLabel = i18n._(TRANSFER_ACTION_LABEL[row.action]);
  return (
    <CardShell first={first}>
      <View className="mb-2.5 flex-row items-start justify-between gap-2.5">
        <View className="min-w-0">
          <View className="flex-row flex-wrap items-baseline gap-1">
            <Text className="text-body font-bold text-foreground" numberOfLines={1}>
              {actionLabel}
            </Text>
            <Text
              className={`text-label font-semibold ${toneClass(
                row.statusTone === "warn" ? "warning" : "neutral",
              )}`}
            >
              {row.status}
            </Text>
          </View>
          <ExplorerTime
            time={row.time}
            hash={row.hash}
            hasExplorerLink={row.hasExplorerLink}
            id={row.id}
            testID={`transfer-explorer-${row.id.replaceAll(":", "-")}`}
            accessibilityLabel={i18n._(
              msg({
                message: `View ${ph({ action: actionLabel })} at ${ph({ time: row.time })} on Hyperliquid Explorer`,
              }),
            )}
          />
        </View>
        <SignedAmount
          value={row.valueChangeValue}
          unit={row.valueChangeAsset}
          tone={row.valueChangeTone}
          label={t`Account Value Change`}
          masked={hideBalances}
        />
      </View>
      <View className="gap-1.5">
        <Row
          size="xs"
          mono={false}
          label={t`Source`}
          value={i18n._(TRANSFER_LOCATION_LABEL[row.source])}
        />
        <Row
          size="xs"
          mono={false}
          label={t`Destination`}
          value={i18n._(TRANSFER_LOCATION_LABEL[row.destination])}
        />
        <Row
          size="xs"
          mono={false}
          label={feeLabel}
          value={row.feeValue === null ? DASH : maskBalance(row.feeValue, hideBalances)}
          tone={row.feeValue === null ? "neutral" : undefined}
        />
        {row.bridgeExplorerTxUrl !== null && (
          <BridgeExplorerLink url={row.bridgeExplorerTxUrl} id={row.id} />
        )}
      </View>
    </CardShell>
  );
}

/**
 * TWAP History 状态 → 文案 + 色（SIGLA-834 照 mockup `stCol`）：Finished = 涨色、Activated = 常规前景色、
 * Untriggered（HL `waitingForTrigger`）= 次色、其余（Terminated / Stopped / Error / Unknown）弱化。
 * 一张表穷尽映射，文案与色不各写一遍分支；`unknown` 是内核把 wire 越界状态收敛后的兜底，不会查不到。
 */
const TWAP_STATUS_PRESENTATION = {
  finished: { label: msg`Finished`, className: "text-long" },
  activated: { label: msg`Activated`, className: "text-foreground" },
  terminated: { label: msg`Terminated`, className: "text-text-3" },
  error: { label: msg`Error`, className: "text-text-3" },
  waitingForTrigger: { label: msg`Untriggered`, className: "text-muted-foreground" },
  stopped: { label: msg`Stopped`, className: "text-text-3" },
  unknown: { label: msg`Unknown`, className: "text-text-3" },
} as const satisfies Record<
  PortfolioTwapHistoryStatus,
  { label: MessageDescriptor; className: string }
>;

/**
 * TWAP History 卡（SIGLA-834 照 mockup `screen-history.jsx` 重排）：去掉币圆，表头
 * `market · direction · TWAP / time`（标题用 canonical 展示名，同 `TradeCard` 口径，SIGLA-517）+
 * 右侧彩色状态文字；字段区单列 KV：Total Size (coin) / Executed Size (coin) / Average Price /
 * Total Runtime / Trigger Price / Max·Min Price / Reduce Only / Randomize。
 *
 * 值走内核发的无单位 `*Value` 字段，`null` = 无值（零成交 / 无触发价 / 无止价）→ 印占位并弱化。
 * Trigger Price / Max·Min Price 来自 HL `trigger.px` / `stopPx`（官方文档未列、testnet 实测存在，
 * 见 docs/spikes/hl-twap-trigger/FINDINGS.md）；触发后 HL 把 trigger 置 null，故触发价只在未触发时有值。
 * 内核发的 `"Yes" | "No"` 与状态都是稳定令牌，展示值由壳本地化——否则同一张母单在 Active /
 * History 两个子表里一个「是」一个「Yes」。
 */
export function TwapHistoryCard({
  row,
  first,
}: {
  row: PortfolioTwapHistoryActivityRow;
  first: boolean;
}) {
  const { t, i18n } = useLingui();
  const statusPresentation = TWAP_STATUS_PRESENTATION[row.status];
  const totalSizeLabel = i18n._(msg({ message: `Total Size (${ph({ coin: row.coin })})` }));
  const executedSizeLabel = i18n._(msg({ message: `Executed Size (${ph({ coin: row.coin })})` }));

  return (
    <CardShell first={first}>
      <View className="mb-2.5 flex-row items-start justify-between gap-2.5">
        <View className="min-w-0">
          <View className="flex-row flex-wrap items-baseline gap-1">
            <Text className="text-body font-bold text-foreground" numberOfLines={1}>
              {row.market}
            </Text>
            <Text className={`text-label font-semibold ${toneClass(row.directionSide)}`}>
              {row.direction}
            </Text>
            <Text className="text-label text-text-3">
              {" · "}
              {t`TWAP`}
            </Text>
          </View>
          <Text className="mt-0.5 text-caption tabular-nums text-text-3">{row.time}</Text>
        </View>
        <Text
          className={`shrink-0 pt-0.5 text-label font-semibold ${statusPresentation.className}`}
        >
          {i18n._(statusPresentation.label)}
        </Text>
      </View>
      <View className="gap-1.5">
        <Row size="xs" mono={false} label={totalSizeLabel} value={row.totalSizeValue} />
        <Row
          size="xs"
          mono={false}
          label={executedSizeLabel}
          value={row.executedSizeValue ?? DASH}
          tone={row.executedSizeValue === null ? "neutral" : undefined}
        />
        <Row
          size="xs"
          mono={false}
          label={t`Average Price`}
          value={row.averagePriceValue ?? DASH}
          tone={row.averagePriceValue === null ? "neutral" : undefined}
        />
        <Row size="xs" mono={false} label={t`Total Runtime`} value={row.totalRuntime} />
        <Row
          size="xs"
          mono={false}
          label={t`Trigger Price`}
          value={row.triggerPriceValue ?? DASH}
          tone={row.triggerPriceValue === null ? "neutral" : undefined}
        />
        <Row
          size="xs"
          mono={false}
          label={t`Max / Min Price`}
          value={row.maxMinPriceValue ?? DASH}
          tone={row.maxMinPriceValue === null ? "neutral" : undefined}
        />
        <Row
          size="xs"
          mono={false}
          label={t`Reduce Only`}
          value={row.reduceOnly === "Yes" ? t`Yes` : t`No`}
        />
        <Row
          size="xs"
          mono={false}
          label={t`Randomize`}
          value={row.randomize === "Yes" ? t`Yes` : t`No`}
        />
      </View>
    </CardShell>
  );
}
