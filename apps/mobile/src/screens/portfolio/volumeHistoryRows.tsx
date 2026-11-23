// Volume History 的行级视觉件（SIGLA-1063 起于 sheet，SIGLA-788 抽出）—— Volume History sheet 与 Fees 屏共用：
// 列头 / 单日行 / 非就绪占位（loading · error · empty）/ 脚注。两处只差外层容器（sheet 内 `ScrollView` 定档
// `.map()`、Fees 屏整页 FlashList），行版式与文案同一份。
//
// 列口径与 web `VolumeDialog` 一致：Exchange = 全交易所当日成交量（`exchange`），Maker / Taker = 用户的
// **weighted** 量（`userAdd` / `userCross`，即计入费率档的加权量）。自己当日无成交（weighted maker 与 taker
// 皆 0）的行把 Maker / Taker 弱化（照稿）。
//
// 脚注每一句都有 HL 官方出处（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees）：
//   · 「Fees are based on your rolling 14 day volume and are assessed at the end of each day in UTC.」
//     ⇒ UTC 口径、当日未结算故不含当日；
//   · 「Perps and spot volume will be counted together to determine your fee tier, and spot volume will
//     count double toward your fee tier.」
// 设计稿的「outcome 双倍计入」官方未载明（文档只写 outcome「Only fee-paying volume is counted」），不写。
//
// 隐私（ADR-0137）：Maker / Taker 是用户自己的成交额 ⇒ 遮罩；Exchange 是全交易所公开量，不遮。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { DailyUserVolumeHistory } from "@sigla/perps";

import { compactUsd } from "../../platform/format/compactUsd";
import { maskBalance } from "../../platform/format/maskPnl";
import { Skeleton, SkeletonList, StatePanel } from "../../ui";
import type { VolumeHistoryRead } from "./useVolumeHistoryRead";

/** HL 只回最近 14 个已结束日——骨架行数与就绪态行数同一个数，切换不跳版。 */
const SKELETON_ROWS = 14;

const DATE_COL = "flex-1";
const EXCHANGE_COL = "flex-[1.3] text-right";
const USER_COL = "flex-1 text-right";

export function VolumeHistoryColumnHeader() {
  const { t } = useLingui();
  const cell = "text-label font-semibold text-text-3";
  return (
    <View className="flex-row pb-2">
      <Text className={`${DATE_COL} ${cell}`}>{t`Date`}</Text>
      <Text className={`${EXCHANGE_COL} ${cell}`}>{t`Exchange`}</Text>
      <Text className={`${USER_COL} ${cell}`}>{t`Maker`}</Text>
      <Text className={`${USER_COL} ${cell}`}>{t`Taker`}</Text>
    </View>
  );
}

function userVolume(value: BigNumber, hideBalances: boolean): string {
  return maskBalance(compactUsd(value), hideBalances);
}

export function VolumeHistoryRow({
  row,
  hideBalances,
}: {
  row: DailyUserVolumeHistory;
  hideBalances: boolean;
}) {
  const traded = !row.weightedMakerVolume.isZero() || !row.weightedTakerVolume.isZero();
  const userTone = traded ? "text-foreground" : "text-text-3";
  return (
    <View
      testID={`portfolio-volume-row-${row.date}`}
      className="flex-row items-center border-t border-hair py-2.5"
    >
      {/* UTC 日期 `YYYY-MM-DD` → `MM-DD`（照稿；14 天窗口内月日足以区分） */}
      <Text className={`${DATE_COL} text-label tabular-nums text-muted-foreground`}>
        {row.date.slice(5)}
      </Text>
      <Text className={`${EXCHANGE_COL} text-label font-semibold tabular-nums text-foreground`}>
        {compactUsd(row.exchangeVolume)}
      </Text>
      <Text className={`${USER_COL} text-label tabular-nums ${userTone}`}>
        {userVolume(row.weightedMakerVolume, hideBalances)}
      </Text>
      <Text className={`${USER_COL} text-label tabular-nums ${userTone}`}>
        {userVolume(row.weightedTakerVolume, hideBalances)}
      </Text>
    </View>
  );
}

/** 行位的非就绪占位：loading 骨架 / error + Retry / 就绪零行空态；有行时返回 null（由容器渲染行）。 */
export function VolumeHistoryPlaceholder({ read }: { read: VolumeHistoryRead }) {
  const { t } = useLingui();

  if (read.kind === "loading") {
    return (
      <SkeletonList
        testID="portfolio-volume-history-loading"
        accessibilityLabel={t`Loading volume history`}
        count={SKELETON_ROWS}
        renderItem={() => (
          <View className="border-t border-hair py-2.5">
            <Skeleton className="w-full rounded-xs" matchText="text-label" />
          </View>
        )}
      />
    );
  }

  if (read.kind === "error") {
    return (
      <View className="border-t border-hair">
        <StatePanel
          testID="portfolio-volume-history-error"
          size="sm"
          tone="short"
          message={t`We couldn’t load your volume history.`}
          retryLabel={t`Retry loading volume history`}
          onRetry={read.retry}
          isRetrying={read.isRetrying}
        />
      </View>
    );
  }

  if (read.history.length === 0) {
    return (
      <Text
        testID="portfolio-volume-history-empty"
        className="font-normal border-t border-hair py-6 text-center text-body text-text-3"
      >
        {t`No volume history yet`}
      </Text>
    );
  }

  return null;
}

export function VolumeHistoryFootnote() {
  const { t } = useLingui();
  return (
    <Text
      testID="portfolio-volume-history-footnote"
      className="font-normal mb-1 mt-3.5 text-label leading-[18px] text-text-3"
    >
      {t`Dates are in UTC and exclude the current day. Perps and spot volume count together toward your fee tier; spot volume counts double.`}
    </Text>
  );
}
