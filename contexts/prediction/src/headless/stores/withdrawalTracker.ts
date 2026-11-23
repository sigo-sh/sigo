/**
 * withdrawalTracker — 「这个账户有一笔提现在途」的持久记录，**按账户单槽**。
 *
 * **为什么必须持久化**：一笔提现是**不可逆的资金移动**，而它的完成要跨「Polygon 回执 → 桥换币 →
 * 到目标链」几十秒到几分钟。关掉弹窗（或刷新页面）就失联，意味着用户只能去区块浏览器自己猜。
 * 沿用充值那套基线持久化模式（`depositBaseline`，zustand persist + 按账户分键），**不新造第二套机制**。
 *
 * **单槽**（一个账户同时只跟一笔）是有意的：v1 的 UI 只有一个弹窗、一条进度；做成队列会引出
 * 「哪一笔是当前这笔」的新问题，而我们还没有任何需要它的场景（YAGNI）。新的一笔覆盖旧的——
 * 旧那笔的钱已经在链上走了，追踪记录丢掉不改变事实，且用户手上有 txHash。
 *
 * ⚠️ **记录里存的是 `address`（提现中转地址）而不是目的地地址**：`/status` 要查的是它。
 * 它在这里是**追踪凭据**，不是可复用的转账目标——下一笔提现必须重新申请（ADR-0082 决策 6）。
 *
 * **零身份、纯客户端**（同 `eventFavorites` / `depositBaseline` 的 zustand persist 范式）。
 * 平台 storage 由壳注入，headless 不依赖 browser global。
 */
import { create } from "zustand";
import { combine, persist } from "zustand/middleware";

import {
  createPredictionJSONStorage,
  type PredictionDeviceStorage,
} from "./predictionDeviceStorage";

/** 一笔在途提现。金额存**字符串**（BigNumber 不可 JSON 序列化，number 会丢精度）。 */
export interface WithdrawalRecord {
  /** bridge 中转地址——`/status` 的查询主体。 */
  readonly address: string;
  readonly chainId: string;
  readonly tokenAddress: string;
  /** 目标币的展示名（记下来，免得关窗重开后还要反查资产表才知道「提的是什么」）。 */
  readonly symbol: string;
  /** 收款地址（用户填的那个）。 */
  readonly recipient: string;
  /** 提现额，human 单位 pUSD 的字符串。 */
  readonly amountPusd: string;
  /** Polygon 上那笔转账的哈希；`null` = 还没提交上链。 */
  readonly txHash: string | null;
  /** 转账回执到达的时刻；`null` = 还没上链确认。**上链完成的权威事实是回执，不是余额变化。** */
  readonly confirmedAtMs: number | null;
  readonly startedAtMs: number;
}

interface TrackerState {
  /** key = 账户地址小写；单槽。 */
  readonly records: Readonly<Record<string, WithdrawalRecord>>;
}

const INITIAL: TrackerState = { records: {} };

export const withdrawalTrackerStore = create(
  persist(
    combine(INITIAL, (set, get) => ({
      /** 开一笔（覆盖同账户的旧记录，见文件头「单槽」）。 */
      start: (account: string, record: WithdrawalRecord) => {
        set({ records: { ...get().records, [account.toLowerCase()]: record } });
      },
      /**
       * 补上 txHash + 本次用掉的提现地址（转账已提交上链）。记录不存在时什么都不做——
       * 那说明用户已经 dismiss 了。
       */
      markSubmitted: (account: string, txHash: string, address: string) => {
        const key = account.toLowerCase();
        const existing = get().records[key];
        if (existing === undefined) return;
        set({ records: { ...get().records, [key]: { ...existing, txHash, address } } });
      },
      /** 回执到达（上链确认）。同样对已 dismiss 的记录无操作。 */
      markConfirmed: (account: string, txHash: string, address: string, atMs: number) => {
        const key = account.toLowerCase();
        const existing = get().records[key];
        if (existing === undefined) return;
        set({
          records: {
            ...get().records,
            [key]: { ...existing, txHash, address, confirmedAtMs: atMs },
          },
        });
      },
      /** 丢弃记录（用户点了「知道了」，或这一笔失败后重来）。 */
      clear: (account: string) => {
        const key = account.toLowerCase();
        const { [key]: _removed, ...rest } = get().records;
        set({ records: rest });
      },
    })),
    {
      name: "prediction-withdrawal-tracker",
      storage: createPredictionJSONStorage<TrackerState>(),
      partialize: (state) => ({ records: state.records }),
      skipHydration: true,
    },
  ),
);

export async function configureWithdrawalTrackerStorage(
  storage: PredictionDeviceStorage,
): Promise<void> {
  withdrawalTrackerStore.persist.setOptions({
    storage: createPredictionJSONStorage<TrackerState>(storage),
  });
  await withdrawalTrackerStore.persist.rehydrate();
}

/**
 * 某账户的在途提现记录（响应式）。
 *
 * ⚠️ **必须经 `use*` 包装读**，不能裸调 store——裸调会被 React Compiler 误记忆化而漏更新
 * （仓库既有教训）。
 */
export function useWithdrawalRecord(account: string | undefined): WithdrawalRecord | undefined {
  return withdrawalTrackerStore((state) =>
    account === undefined ? undefined : state.records[account.toLowerCase()],
  );
}
