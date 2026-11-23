import type { BeatDirection } from "@sigla/prediction";

/**
 * 涨跌方向 → 语义色类。图表卡（现价 / 差值 / Outcome）与 Outcome 卡共用，别再各写一遍 cascade。
 *
 * `flat`（恰好在线上）与「方向未知」都走中性色——两者都不该被渲成任何一方赢（US 8）。
 */
export function directionToneClass(direction: BeatDirection | null): string {
  switch (direction) {
    case "up":
      return "text-long";
    case "down":
      return "text-short";
    case "flat":
    case null:
      return "text-muted-foreground";
  }
}
