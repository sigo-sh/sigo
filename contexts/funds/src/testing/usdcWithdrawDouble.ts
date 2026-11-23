/**
 * useUsdcWithdraw 的测试替身：**真**会话编排（报价 / 可提上限 / 守卫提交 / 进度）+ 假读源与假 mutation，
 * 不发 Circle 报价请求、不签名。壳测试在 `@sigla/funds` 包根 mock 里用它顶替 `useUsdcWithdraw`，
 * 只控制 Circle 报价与 mutation 替身——不在壳测试里复刻编排逻辑。
 *
 * `withdraw` 收的是「真实 hook 会传给 `useWithdraw` 的 options」：测试可从中取 `onProgress` 模拟
 * 执行计划进度、取 `afterWrite` 断言壳注入的回读。
 */
import type BigNumber from "bignumber.js";

import {
  cctpWithdrawFeeUsdc,
  composeUsdcWithdraw,
  useWithdrawProgress,
  type UsdcWithdraw,
  type UsdcWithdrawSources,
  type UseUsdcWithdrawOptions,
} from "../headless/hooks/withdrawal-flow/useUsdcWithdraw";
import type { UseWithdrawOptions } from "../headless/hooks/withdrawal-flow/useWithdraw";

export interface UsdcWithdrawSourcesDouble {
  /** Circle 报价（非 CCTP route 恒按 null 处理）；缺省 null。 */
  readonly cctpFee?: BigNumber | null;
  readonly cctpFeePending?: boolean;
  readonly cctpFeeError?: Error | null;
  readonly withdraw: (options: UseWithdrawOptions) => UsdcWithdrawSources["withdraw"];
  /** 缺省 true。 */
  readonly walletReady?: boolean;
}

export function useUsdcWithdrawDouble(
  options: UseUsdcWithdrawOptions,
  sources: UsdcWithdrawSourcesDouble,
): UsdcWithdraw {
  const progress = useWithdrawProgress();
  const fee = {
    data: options.route.id === "cctp" ? (sources.cctpFee ?? null) : null,
    isPending: sources.cctpFeePending ?? false,
    error: sources.cctpFeeError ?? null,
  };
  const withdraw = sources.withdraw({
    route: options.route,
    cctpFeeUsdc: cctpWithdrawFeeUsdc(fee),
    onProgress: progress.onProgress,
    afterWrite: options.afterWrite,
  });
  return composeUsdcWithdraw(options, {
    fee,
    withdraw,
    walletReady: sources.walletReady ?? true,
    progress: progress.progress,
    clearProgress: progress.clear,
  });
}
