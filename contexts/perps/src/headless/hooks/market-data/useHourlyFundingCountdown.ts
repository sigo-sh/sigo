import type { MarketDataDemand } from "@sigla/shared-kernel";

import { formatFundingCountdown } from "../../../application/format/formatFundingCountdown";
import { nextHourlyFundingTs } from "../../../domain/calculators";
import { useDisplaySelection } from "./useDisplaySelection";

let now = Date.now();
const listeners = new Set<() => void>();
let intervalId: ReturnType<typeof setInterval> | undefined;
const clock = {
  getSnapshot: () => now,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    now = Date.now();
    if (intervalId === undefined) {
      intervalId = setInterval(() => {
        now = Date.now();
        for (const notify of listeners) notify();
      }, 1000);
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && intervalId !== undefined) {
        clearInterval(intervalId);
        intervalId = undefined;
      }
    };
  },
};

/** 本地时钟无订阅可言，只吃 `demand.display`：看不见时不按秒重渲。 */
export function useHourlyFundingCountdown(demand: MarketDataDemand): {
  countdown: number;
  countdownStr: string;
} {
  const now = useDisplaySelection(clock, (value) => value, demand.display);

  // eslint-disable-next-line no-restricted-syntax -- 时间秒数取整，不涉及金融量。
  const countdown = Math.max(0, Math.floor((nextHourlyFundingTs(now) - now) / 1000));
  const formatted = formatFundingCountdown(countdown);
  return { countdown, countdownStr: formatted ? ` / ${formatted}` : "" };
}
