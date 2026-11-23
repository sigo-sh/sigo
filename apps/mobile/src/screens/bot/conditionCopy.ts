// 条件 Routine 的界面文案（SIGLA-1661，bot/ 根：Routine 面、线程命中卡与确认卡共用）：kind 名、单条条件的一句话、检查间隔说明（价格类 / 状态类各一句）、命中行。
// 🔒 全产品不说「实时」：条件按检查间隔判定，卡片写明「每 N 分钟检查一次」（i18n catalog 由 `conditionCopy.test` 扫）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  CalendarAttendeeFilter,
  Condition,
  ConditionKind,
  ConditionTrigger,
  FundingSide,
  RunHit,
} from "@sigla/routines";

/** 价格类（按检查间隔内的穿越判）与状态类（按检查时刻判）——卡片说明分两种写。 */
export function isPriceCondition(kind: ConditionKind): boolean {
  return kind === "price_cross";
}

export function useConditionKindLabel(): (kind: ConditionKind) => string {
  const { t } = useLingui();
  return (kind) => {
    switch (kind) {
      case "price_cross":
        return t`Price cross`;
      case "liquidation_distance":
        return t`Liquidation distance`;
      case "margin_ratio":
        return t`Margin ratio`;
      case "funding_rate":
        return t`Funding rate`;
      case "position_change":
        return t`Position change`;
      case "calendar_upcoming":
        return t`Upcoming calendar event`;
      case "email_received":
        return t`New email`;
    }
  };
}

export function useFundingSideLabel(): (side: FundingSide) => string {
  const { t } = useLingui();
  return (side) => {
    switch (side) {
      case "long_pays":
        return t`Longs pay`;
      case "short_pays":
        return t`Shorts pay`;
      case "either":
        return t`Either side`;
      case "adverse":
        return t`Against my position`;
    }
  };
}

/** 日程临近的参会人筛选（ADR-0297 §3）。 */
export function useCalendarAttendeesLabel(): (filter: CalendarAttendeeFilter) => string {
  const { t } = useLingui();
  return (filter) => {
    switch (filter) {
      case "any":
        return t({ message: "Any", context: "bot-calendar-attendees" });
      case "with_others":
        return t`With others`;
      case "alone":
        return t`Just me`;
    }
  };
}

/** 单条条件的一句话（确认卡 / 详情 / 表单预览共用）；数值原样照抄，不换算。 */
export function useConditionSummary(): (condition: Condition) => string {
  const { t, i18n } = useLingui();
  const sideLabel = useFundingSideLabel();
  return (condition) => {
    switch (condition.kind) {
      case "price_cross": {
        const { coin, price } = condition;
        return condition.direction === "above"
          ? i18n._(msg({ message: `${ph({ coin })} price crosses above ${ph({ price })}` }))
          : i18n._(msg({ message: `${ph({ coin })} price crosses below ${ph({ price })}` }));
      }
      case "liquidation_distance": {
        const pct = condition.thresholdPct;
        if (condition.target.scope === "coin") {
          const coin = condition.target.coin;
          return i18n._(
            msg({ message: `${ph({ coin })} position within ${ph({ pct })}% of liquidation` }),
          );
        }
        return i18n._(msg({ message: `Any position within ${ph({ pct })}% of liquidation` }));
      }
      case "margin_ratio": {
        const ratio = condition.threshold;
        return i18n._(msg({ message: `Account margin ratio at or above ${ph({ ratio })}` }));
      }
      case "funding_rate": {
        const rate = condition.hourlyRatePct;
        const side = sideLabel(condition.side);
        if (condition.target.scope === "coin") {
          const coin = condition.target.coin;
          return i18n._(
            msg({
              message: `${ph({ coin })} funding at or above ${ph({ rate })}%/h · ${ph({ side })}`,
            }),
          );
        }
        return i18n._(
          msg({
            message: `Funding on coins I hold at or above ${ph({ rate })}%/h · ${ph({ side })}`,
          }),
        );
      }
      case "position_change": {
        const coin = condition.target.scope === "coin" ? condition.target.coin : null;
        const pct = condition.sizeChangePct;
        if (pct !== undefined) {
          return coin === null
            ? i18n._(
                msg({ message: `Any position opens, closes, flips or changes by ${ph({ pct })}%` }),
              )
            : i18n._(
                msg({
                  message: `${ph({ coin })} position opens, closes, flips or changes by ${ph({ pct })}%`,
                }),
              );
        }
        return coin === null
          ? t`Any position opens, closes or flips`
          : i18n._(msg({ message: `${ph({ coin })} position opens, closes or flips` }));
      }
      case "calendar_upcoming": {
        const minutes = condition.leadMin;
        return i18n._(
          msg({ message: `A calendar event starts within ${ph({ minutes })} minutes` }),
        );
      }
      case "email_received": {
        const senders = condition.senders.join(", ");
        return i18n._(msg({ message: `New email from ${ph({ senders })}` }));
      }
    }
  };
}

/**
 * 卡片上「每 N 分钟检查一次」（`useTriggerSummary`）之下的说明：价格类「检查间隔内的穿越也会提醒」/ 状态类「按检查时刻
 * 判断」，两类都有就两句。
 */
export function useConditionNotes(): (trigger: ConditionTrigger) => readonly string[] {
  const { t } = useLingui();
  return (trigger) => {
    const kinds = trigger.conditions.map((condition) => condition.kind);
    const notes: string[] = [];
    if (kinds.some(isPriceCondition)) {
      notes.push(t`Price conditions also alert on crossings between checks.`);
    }
    if (
      kinds.some(
        (kind) =>
          !isPriceCondition(kind) && kind !== "calendar_upcoming" && kind !== "email_received",
      )
    ) {
      notes.push(t`Account and funding conditions are judged at each check.`);
    }
    if (kinds.includes("calendar_upcoming")) {
      notes.push(
        t`Calendar conditions see times and attendance only, never titles. Each event alerts once.`,
      );
    }
    if (kinds.includes("email_received")) {
      notes.push(
        t`Email conditions see the sender and sign-in checks only, never subjects or bodies. New mail since the last check alerts once.`,
      );
    }
    return notes;
  };
}

/** 线程命中卡的一行：kind + 币 + 观测值 vs 阈值（数值照抄 hits，单位按 kind）。 */
export function useHitLine(): (hit: RunHit) => { label: string; value: string } {
  const { i18n } = useLingui();
  const kindLabel = useConditionKindLabel();
  return (hit) => {
    const { observed, threshold } = hit;
    const label = hit.coin === null ? kindLabel(hit.kind) : `${kindLabel(hit.kind)} · ${hit.coin}`;
    switch (hit.kind) {
      case "liquidation_distance":
        return {
          label,
          value: i18n._(msg({ message: `${ph({ observed })}% · threshold ${ph({ threshold })}%` })),
        };
      case "funding_rate":
        return {
          label,
          value: i18n._(
            msg({ message: `${ph({ observed })}%/h · threshold ${ph({ threshold })}%/h` }),
          ),
        };
      case "position_change":
        return {
          label,
          value: i18n._(msg({ message: `Size ${ph({ observed })} · was ${ph({ threshold })}` })),
        };
      case "price_cross":
      case "margin_ratio":
        return {
          label,
          value: i18n._(msg({ message: `${ph({ observed })} · threshold ${ph({ threshold })}` })),
        };
      case "calendar_upcoming":
        return {
          label,
          value: i18n._(
            msg({ message: `${ph({ observed })} event(s) within ${ph({ threshold })} min` }),
          ),
        };
      case "email_received":
        return { label, value: i18n._(msg({ message: `${ph({ observed })} new email(s)` })) };
    }
  };
}
