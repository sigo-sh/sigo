import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { CryptoCadence } from "@sigla/prediction";

/**
 * useUpDownTitle — 从结构化零件（ticker + cadence）拼**本地化**的 updown 简洁标题（票 17，决策甲）。
 *
 * `en → "BTC Up or Down 5m"`（对齐官方 series 标题）；`zh-CN → 译者定`。整条是一个 Lingui 消息带占位——
 * `ticker` 不译、`Up or Down` 及**语序**交译者、`cadence` 用**已本地化的紧凑标签**注入（故 cadence 也可译）。
 * i18n 宏在**壳**（ADR-0012 per-context catalog；domain 只吐零件，不烘焙英文串，ADR-0059）。
 *
 * ticker/cadence 缺（未知资产）→ 回退 `fallback`（= 冗长 `event.title`，不比现状差）。
 */
export function useUpDownTitle(
  ticker: string | null,
  cadence: CryptoCadence | null,
  fallback: string,
): string {
  const { i18n } = useLingui();
  const cad = useCadenceLabel(cadence);
  if (ticker === null || cad === null) return fallback;

  return i18n._(msg({ message: `${ph({ ticker })} Up or Down ${ph({ cadence: cad })}` }));
}

/**
 * 紧凑 cadence 标签（官方用 `5m` 而非 `5 Min`）；每档一个 `t` 宏 → cadence 也可译。
 *
 * 标题与详情页 `Rules & resolution` 的 `Window` 格**共用这一份**（A-18 D6）——同页两处写同一个
 * 周期，各拼各的迟早会分叉。
 */
export function useCadenceLabel(cadence: CryptoCadence | null): string | null {
  const { t } = useLingui();
  if (cadence === null) return null;

  let cad: string;
  switch (cadence) {
    case "5M":
      cad = t`5m`;
      break;
    case "15M":
      cad = t`15m`;
      break;
    case "1H":
      cad = t`1h`;
      break;
    case "4h":
      cad = t`4h`;
      break;
    case "daily":
      cad = t`Daily`;
      break;
    case "weekly":
      cad = t`Weekly`;
      break;
    case "monthly":
      cad = t`Monthly`;
      break;
    case "yearly":
      cad = t`Yearly`;
      break;
  }
  return cad;
}
