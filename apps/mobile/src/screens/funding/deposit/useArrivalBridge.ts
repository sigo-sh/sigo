// 到账桥入的 React glue（SIGLA-1484，判据见 ./arrivalBridge）：轮询收款钱包 USDC + ETH，到账后由用户点按
// `bridge()` 发桥——事件驱动，不用 effect 自动发。签名句柄套上入金批次（一面确认整批、一次 presence）。
// 确认面 / 系统认证上取消 ⇒ 清掉 mutation 回到 `ready`，不显示成错误；其余失败留在 `error` 供重试。
// 桥 tx 上链由 funds `useDeposit` 写 Deposit Flow（来源 = 收款地址），之后到账检测与阶段页归 Deposit Flow。
import type BigNumber from "bignumber.js";

import type { SessionWallet } from "@sigla/account";
import { classifyWalletError } from "@sigla/account/shell";
import {
  useDeposit,
  useWalletNativeBalance,
  useWalletUsdcBalance,
  type FundingRoute,
} from "@sigla/funds";
import { depositArrivalReadiness, quoteFundingRoute } from "@sigla/funds/shell";
import { asAddress } from "@sigla/shared-kernel";

import { arrivalBridgePhase, type ArrivalBridgePhase } from "./arrivalBridge";

/** 余额轮询间隔：等用户转入，节流以免压公共 RPC（与 funds 自动桥同值）。 */
const POLL_INTERVAL_MS = 8_000;

export interface ArrivalBridge {
  readonly phase: ArrivalBridgePhase;
  readonly usdcBalance: BigNumber | undefined;
  readonly error: Error | null;
  /** 用户点「存入」：把当前全部 USDC 桥进 Hyperliquid。非 `ready` 时 no-op。 */
  readonly bridge: () => void;
  readonly reset: () => void;
}

export function useArrivalBridge({
  wallet,
  route,
  cctpFeeUsdc,
  enabled,
}: {
  /** master 发布句柄；null = 未就绪。 */
  readonly wallet: SessionWallet | null;
  readonly route: FundingRoute;
  readonly cctpFeeUsdc: string | null;
  /** false = 不轮询（失焦、非静默签名钱包、USDT 兑换中、已有在途入金 / 提现）。 */
  readonly enabled: boolean;
}): ArrivalBridge {
  const deposit = useDeposit({
    wallet,
    route,
    cctpFeeUsdc,
    flowOrigin: "receive-address",
  });
  // 发出后停轮询：之后到账靠 Deposit Flow（HL 账本）而非余额。
  const polling = enabled && wallet !== null && deposit.isIdle;
  const address = polling && wallet ? asAddress(wallet.address) : null;
  const refetchInterval: number | false = polling ? POLL_INTERVAL_MS : false;
  const usdc = useWalletUsdcBalance({ address, route, refetchInterval });
  const eth = useWalletNativeBalance({ address, refetchInterval });

  const quote = quoteFundingRoute(route, "deposit", cctpFeeUsdc);
  const readiness = depositArrivalReadiness({
    usdcBalance: usdc.data,
    ethBalance: eth.data,
    quote,
  });
  const phase = arrivalBridgePhase({ readiness, bridgeStatus: deposit.status });

  const bridge = () => {
    if (phase !== "ready" || usdc.data === undefined) return;
    deposit.mutate(usdc.data.toFixed(), {
      onError: (error) => {
        if (classifyWalletError(error) === "userRejected") deposit.reset();
      },
    });
  };

  return {
    phase,
    usdcBalance: usdc.data,
    error: deposit.error,
    bridge,
    reset: deposit.reset,
  };
}
