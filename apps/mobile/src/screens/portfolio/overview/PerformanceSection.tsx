// Portfolio 子视图 Performance 区（设计稿 portfolio-tabs.jsx `MPortfolioTab` 的 MPFSection，SIGLA-1062）——
// 标题右侧区间名 + PNL / Volume / Max Drawdown 三行，与区间盈亏行、曲线同一个区间值、同一份快照摘要；
// 末尾照稿接两条可点行：14D Volume（拉起 Volume History sheet，SIGLA-1063 原独立卡并入）与
// Fees (Taker / Maker)（perps 费率，跳 /fees）。
//
// 两条读互不绑架：区间三行随账户摘要快照（`history` 缺席 = 摘要未 ready，三行不出）；14D Volume / Fees
// 是 HL `userFees` 另一条读（自带三态 + 60s 轮询），区头与这两行常驻。费率不是余额，不遮罩。
//
// 三行口径与 web `PerformanceCard`（全产品口径）逐位一致：
//   · PNL = 所选窗口 `pnlHistory` 首尾差（`pnlChangeUsdc`）。web 取末点（`latestPnlUsdc`），二者等值：
//     HL 每个窗口的 `pnlHistory` 首点恒为 `0.0`（mainnet `info.portfolio` 实测 8 窗口皆然；官方 doc
//     https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-graphs 未载明窗口归零，故以实测为据）。
//     取首尾差是让 PNL 行与上方徽标 / PNL 大数说同一个数——即便 HL 将来改了窗口基点也不会互相矛盾。
//   · Volume = 该窗口全产品 `vlm`（不用 `perp*`），镜像门 HALF_UP 两位。
//   · Max Drawdown = 现有 running-peak 算法（`MaxDrawdownCalculator`），百分比两位。
//
// 隐私（ADR-0137）：PNL / Volume 是金额类 ⇒ 遮罩（PNL 连涨跌色一并中性化）；Max Drawdown 是百分比 ⇒ 不遮。
// 读状态：history 切片未到出骨架、读不到印 `Unavailable`——不印 `$0.00` / `0.00%` 假值；该档快照缺席
// （ready 但 HL 未回该窗口）是「没数据」，印 `--`（同 web）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type {
  AccountSummarySliceRead,
  PortfolioHistorySnapshot,
  PortfolioRangeKey,
} from "@sigla/portfolio";
import { formatPct, rangeSummaryOf } from "@sigla/portfolio/shell";
import { safeBN, type Address } from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { formatOfficialUsd, pnlTone } from "../../../platform/format/usd";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Row, Sheet, Skeleton, useSheet, type RowTone } from "../../../ui";
import { formatAccountFeeRate } from "../feeRateDisplay";
import { formatPnlUsd } from "../format";
import { formatRollingVolume } from "../rollingVolumeDisplay";
import { useVolumeHistoryRead, type VolumeHistoryRead } from "../useVolumeHistoryRead";
import { useRangeName } from "./portfolioRange";
import { VolumeHistorySheet } from "./VolumeHistorySheet";

interface PerformanceRowSpec {
  readonly label: string;
  readonly value: string;
  readonly tone: RowTone | undefined;
  readonly testID: string;
}

/** 可点行（稿 14D Volume / Fees 行）：label 左、mono 值 + › 右；值随 `userFees` 读三态。 */
function LinkRow({
  label,
  read,
  value,
  testID,
  divider,
  onPress,
}: {
  label: string;
  divider: boolean;
  read: VolumeHistoryRead;
  value: (ready: Extract<VolumeHistoryRead, { kind: "ready" }>) => string;
  testID: string;
  onPress: () => void;
}) {
  const { t } = useLingui();
  return (
    <Row
      divider={divider}
      label={label}
      value={
        read.kind === "loading" ? undefined : read.kind === "error" ? t`Unavailable` : value(read)
      }
      tone={read.kind === "error" ? "neutral" : undefined}
      trailing={
        read.kind === "loading" ? (
          <Skeleton
            testID={`${testID}-loading`}
            className="w-20 rounded-xs"
            matchText="text-body"
          />
        ) : undefined
      }
      chevron
      onPress={onPress}
      testID={testID}
    />
  );
}

export function PerformanceSection({
  history,
  rangeKey,
  address,
}: {
  /** 账户摘要未 ready 时缺席：区间三行不出（不印 `$0.00` 假值），区头与 userFees 两行照常。 */
  history: AccountSummarySliceRead<ReadonlyArray<PortfolioHistorySnapshot>> | undefined;
  rangeKey: PortfolioRangeKey;
  address: Address;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const hideBalances = useHideBalances();
  const rangeName = useRangeName(rangeKey);
  const feesRead = useVolumeHistoryRead(address, useScreenDemand());
  // Volume History 由本卡自持（ADR-0233，SIGLA-1917）：body 跟随当前地址现读。
  const volumeHistorySheet = useSheet();

  const summary = rangeSummaryOf(history?.status === "ready" ? history.value : undefined, rangeKey);
  const pnl = summary ? safeBN(summary.pnlChangeUsdc) : undefined;
  const volume = summary ? safeBN(summary.volumeUsdc) : undefined;
  const maxDrawdown = summary ? safeBN(summary.maxDrawdownPct) : undefined;
  // 只遮**真有值**的格：`--` 是「没数据」，遮成掩码会让用户分不清藏起来与没加载出来。
  const maskAmounts = hideBalances && summary !== undefined;

  const rows: ReadonlyArray<PerformanceRowSpec> = [
    {
      label: t`PNL`,
      value: maskBalance(formatPnlUsd(pnl), maskAmounts),
      tone: maskAmounts ? undefined : pnlTone(pnl),
      testID: "portfolio-performance-pnl",
    },
    {
      label: t`Volume`,
      value: maskBalance(formatOfficialUsd(volume), maskAmounts),
      tone: undefined,
      testID: "portfolio-performance-volume",
    },
    {
      label: t`Max Drawdown`,
      value: formatPct(maxDrawdown),
      tone: undefined,
      testID: "portfolio-performance-max-drawdown",
    },
  ];

  return (
    <View className="mt-[22px] px-gutter" testID="portfolio-performance">
      <View className="mb-1 flex-row items-center justify-between gap-2.5 px-0.5">
        <Text className="text-title font-bold text-foreground">{t`Performance`}</Text>
        <Text testID="portfolio-performance-range" className="font-normal text-label text-text-3">
          {rangeName}
        </Text>
      </View>
      {history !== undefined &&
        rows.map((row, index) => (
          <Row
            key={row.testID}
            divider={index > 0}
            label={row.label}
            value={
              history.status === "loading"
                ? undefined
                : history.status === "unavailable"
                  ? t`Unavailable`
                  : row.value
            }
            tone={history.status === "unavailable" ? "neutral" : row.tone}
            trailing={
              history.status === "loading" ? (
                <Skeleton
                  testID={`${row.testID}-loading`}
                  className="w-20 rounded-xs"
                  matchText="text-body"
                />
              ) : undefined
            }
            testID={row.testID}
          />
        ))}
      <LinkRow
        divider={history !== undefined}
        label={t`14D Volume`}
        read={feesRead}
        value={(ready) => formatRollingVolume(ready.rollingVolumeUsdc, hideBalances)}
        testID="portfolio-14d-volume"
        onPress={() => void volumeHistorySheet.present()}
      />
      <LinkRow
        divider
        label={t`Fees (Taker / Maker)`}
        read={feesRead}
        value={(ready) =>
          `${formatAccountFeeRate(ready.perps.takerRate)} / ${formatAccountFeeRate(ready.perps.makerRate)}`
        }
        testID="portfolio-fees"
        onPress={() => router.push("/fees")}
      />
      <Sheet controller={volumeHistorySheet} testID="portfolio-volume-history-native-sheet">
        <VolumeHistorySheet address={address} />
      </Sheet>
    </View>
  );
}
