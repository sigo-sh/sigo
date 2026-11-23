// 策略详情右上角 ⋯ 的动作（从 StrategyDetailScreen 拆出，2026-11-23）：底栏没放的那个部署动作（主按钮是 Go live / View live deployment 时给
// Paper trade，主按钮是 Paper trade 且能开实盘时给 Go live）、View code、Rename、Delete（2026-11-23 策略稿裁决 #5；删除是破坏性，系统画红字）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { ActionMenuAction } from "../../../ui";
import type { DetailPrimary, MoreAction } from "./DetailActions";

export function moreMenuActions(
  i18n: I18n,
  {
    primary,
    hasVersion,
    hasSource,
    canGoLive,
  }: {
    readonly primary: DetailPrimary;
    readonly hasVersion: boolean;
    readonly hasSource: boolean;
    readonly canGoLive: boolean;
  },
): ReadonlyArray<ActionMenuAction<MoreAction>> {
  const deploy: ActionMenuAction<MoreAction>[] =
    (primary === "go-live" || primary === "view-live") && hasVersion
      ? [{ key: "paper-trade", label: i18n._(msg`Paper trade`), systemImage: "plus.circle" }]
      : primary === "paper-trade" && canGoLive
        ? [
            {
              key: "go-live",
              label: i18n._(msg`Go live`),
              systemImage: "chart.line.uptrend.xyaxis",
            },
          ]
        : [];
  return [
    ...deploy,
    ...(hasSource
      ? [
          {
            key: "view-code" as const,
            label: i18n._(msg`View code`),
            systemImage: "chevron.left.forwardslash.chevron.right" as const,
          },
        ]
      : []),
    { key: "rename", label: i18n._(msg`Rename`), systemImage: "pencil" },
    { key: "delete", label: i18n._(msg`Delete`), systemImage: "trash", tone: "short" },
  ];
}
