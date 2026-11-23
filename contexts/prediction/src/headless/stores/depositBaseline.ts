/**
 * depositBaseline — 「本次充值开始前，账户里有多少 pUSD / 从什么时刻起算」的持久基线。
 *
 * **为什么必须持久化**：到账判据是「余额比**充值前**涨了」，而那个「充值前」是个**会话外**的事实。
 * 若把基线放 `useState`（`contexts/funds` 早先的 equity 基线到账判据就是这么做的，ADR-0155 已退役），**导航离开页面即丢**
 * ⇒ 用户打完钱去别处逛一圈回来，我们就再也说不出「涨了没有」——只能装作什么都没发生。
 * PRD user story 20 明确要求「**导航离开后仍持续追踪**，不必守着一个页面」⇒ 落设备持久化 storage。
 *
 * `sinceMs` 同样关键：**`/status` 返回该地址的\*\*全部历史\*\*转账**（实测几天前那笔至今仍在响应里）
 * ⇒ 没有起算时刻，一个有历史的地址会被永久判成「刚充过值」。见 `recentLegs`。
 *
 * **零身份、纯客户端**（同 `eventFavorites` 的 zustand persist 范式）：按**账户地址**分键——
 * 换账户不该继承别人的基线。
 * 平台 storage 由壳注入，headless 不依赖 browser global。
 */
import { create } from "zustand";
import { combine, persist } from "zustand/middleware";

import { safeBN } from "@sigla/shared-kernel";

import {
  createPredictionJSONStorage,
  type PredictionDeviceStorage,
} from "./predictionDeviceStorage";

/** 一个账户的基线。金额存**字符串**（BigNumber 不可 JSON 序列化，且 number 会丢精度）。 */
export interface DepositBaseline {
  readonly pusd: string;
  /** 起算时刻（ms）——早于它的桥腿属于「上一次」，不算本次。 */
  readonly sinceMs: number;
}

interface BaselineState {
  /** key = 账户地址小写。 */
  readonly baselines: Readonly<Record<string, DepositBaseline>>;
}

const INITIAL: BaselineState = { baselines: {} };

export const depositBaselineStore = create(
  persist(
    combine(INITIAL, (set, get) => ({
      /**
       * 武装基线（记下「此刻余额 + 此刻时间」）。**幂等**——可以每次余额刷新都调。
       *
       * ⚠️ **已武装则不覆盖**：基线一旦立起，就必须在整个充值期间**保持不动**——每次余额刷新都
       * 重记基线的话，余额永远等于基线，**到账永远不会被判定**（这类实现最经典的 bug）。
       *
       * ⚠️ **唯一的例外：余额跌到基线之下就重新武装**。基线**不该高于当前余额**——用户若直接在
       * polymarket.com 上花掉了钱，旧基线就成了一道**再也涨不过的坎**，此后每一笔充值都判不出到账。
       * 「余额跌了 ⇒ 旧基线陈旧」是个安全的重整信号（v1 无提现/下单，但用户在官网上动手不受我们管）。
       */
      arm: (account: string, pusd: string, nowMs: number) => {
        const key = account.toLowerCase();
        const existing = get().baselines[key];
        if (existing !== undefined && !safeBN(existing.pusd).isGreaterThan(safeBN(pusd))) return;
        set({ baselines: { ...get().baselines, [key]: { pusd, sinceMs: nowMs } } });
      },
      /** 撤销基线（用户确认「我知道了」之后，为下一笔充值让路）。 */
      disarm: (account: string) => {
        const key = account.toLowerCase();
        const { [key]: _removed, ...rest } = get().baselines;
        set({ baselines: rest });
      },
    })),
    {
      name: "prediction-deposit-baseline",
      storage: createPredictionJSONStorage<BaselineState>(),
      partialize: (state) => ({ baselines: state.baselines }),
      skipHydration: true,
    },
  ),
);

export async function configureDepositBaselineStorage(
  storage: PredictionDeviceStorage,
): Promise<void> {
  depositBaselineStore.persist.setOptions({
    storage: createPredictionJSONStorage<BaselineState>(storage),
  });
  await depositBaselineStore.persist.rehydrate();
}

/**
 * 某账户的基线（响应式）。
 *
 * ⚠️ **必须经 `use*` 包装读**，不能裸调 store——裸调会被 React Compiler 误记忆化而漏更新
 * （仓库既有教训）。
 */
export function useDepositBaseline(account: string | undefined): DepositBaseline | undefined {
  return depositBaselineStore((state) =>
    account === undefined ? undefined : state.baselines[account.toLowerCase()],
  );
}
