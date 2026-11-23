// Volume History sheet（设计稿 portfolio-tabs.jsx `MPortfolioTab` 的 Volume History Sheet，SIGLA-1063）——
// 最近 14 个已结束 UTC 日：Date / Exchange / Maker / Taker + 底部脚注。设计稿把 Maker / Taker 并成一列，
// 票面定为四列，照票。行级视觉件（列口径 / 脚注出处 / 隐私遮罩）见 `volumeHistoryRows`，与 Fees 屏共用。
//
// sheet 自读同一条 `userFees` 查询（同 query key 命中缓存），不吃卡片快照：开着时 60s 轮询的新数据直接进来。
import { useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { sheetBodyListMaxHeight, SheetHeader, SheetScrollView } from "../../../ui";
import { useVolumeHistoryRead } from "../useVolumeHistoryRead";
import {
  VolumeHistoryColumnHeader,
  VolumeHistoryFootnote,
  VolumeHistoryPlaceholder,
  VolumeHistoryRow,
} from "../volumeHistoryRows";

export function VolumeHistorySheet({ address }: { address: Address }) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const hideBalances = useHideBalances();
  const read = useVolumeHistoryRead(address, useScreenDemand());

  return (
    <View testID="portfolio-volume-history-sheet">
      <SheetHeader title={t`Volume History`} />
      <SheetScrollView
        underHeader
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="px-5"
      >
        <VolumeHistoryColumnHeader />
        <VolumeHistoryPlaceholder read={read} />
        {read.kind === "ready" &&
          read.history.map((row) => (
            <VolumeHistoryRow key={row.date} row={row} hideBalances={hideBalances} />
          ))}
        <VolumeHistoryFootnote />
      </SheetScrollView>
    </View>
  );
}
