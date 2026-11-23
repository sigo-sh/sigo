/**
 * useEmbeddedAutoDeposit — embedded 钱包「地址 + 到账自动桥」充值（ADR-0043 B1）。
 *
 * embedded（email/Privy）钱包初始为空、是 HL 账户本体。本 hook 轮询钱包 USDC + ETH 余额，
 * 当 USDC≥min 且 ETH≥gas 时**自动**用钱包（Privy 无确认弹窗）签一笔 `USDC→bridge` transfer
 * 把全部 USDC 桥进 HL。桥 tx 上链即写入 Deposit Flow（来源 = 收款地址，txHash = 桥 tx；ADR-0155
 * 决策 5），之后到账检测归 `useDepositFlow`（HL 账本），与 external 同一条时间线。
 *
 * 轮询何时开由调用方的 `enabled` 定（武装态见 `useAutoDepositArming`：入口首次打开即武装、关掉后
 * 继续，直到桥发出或登出）；桥发出后本 hook 自己停轮询（mutation 离开 idle）。
 *
 * 分支逻辑全在纯函数 `autoDepositState`（五态派生 + 是否该发桥），本 hook 只做 React glue：
 * 轮询 + 一个 effect 触发 mutate。**只发一次**：纯逻辑层 `shouldFireAutoDeposit` 在 mutation
 * 离开 idle 后恒 false，再叠加 ref 守卫兜底 StrictMode 双调。
 */
import { useEffect, useRef } from "react";
import type BigNumber from "bignumber.js";

import { usePlatformRuntime } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";

import {
  getDefaultFundingRoute,
  getFundingRoutes,
  type FundingRoute,
} from "../../domain/FundingRoute";
import { minimumDepositForRoute } from "../../domain/fundingRouteAmount";
import { defaultUsdcRouting } from "../../domain/usdcRouting";
import type { DepositWallet } from "../../infrastructure/deposit/DepositExecutor";
import {
  deriveAutoDepositPhase,
  shouldFireAutoDeposit,
  type AutoDepositPhase,
} from "./autoDepositState";
import { useDeposit } from "./deposit-flow/useDeposit";
import { useWalletNativeBalance } from "./useWalletNativeBalance";
import { useWalletUsdcBalance } from "./useWalletUsdcBalance";

/** 余额轮询间隔（ms）：等用户转入资金，节流以免压公共 RPC。 */
const DEFAULT_POLL_INTERVAL_MS = 8_000;

export interface UseEmbeddedAutoDepositOptions {
  /** embedded master 钱包；null = 未就绪。 */
  readonly wallet: DepositWallet | null;
  readonly route?: FundingRoute;
  readonly cctpFeeUsdc?: string | null;
  /** 为 false 时不轮询/不发桥（未武装、非 embedded、route 未定、USDT 兑换中等）。 */
  readonly enabled: boolean;
  /** 余额轮询间隔（ms）覆盖。 */
  readonly pollIntervalMs?: number;
}

export interface UseEmbeddedAutoDepositResult {
  readonly phase: AutoDepositPhase;
  readonly usdcBalance: BigNumber | undefined;
  readonly ethBalance: BigNumber | undefined;
  /** 自动桥发出的 Arbitrum tx hash（submitted 后可用）。 */
  readonly txHash: `0x${string}` | undefined;
  readonly error: Error | null;
  /** 重置：清桥 mutation + 解除 fire 守卫，恢复轮询/可再次自动桥（重试用）。 */
  reset: () => void;
}

export function useEmbeddedAutoDeposit({
  wallet,
  route: routeOverride,
  cctpFeeUsdc = null,
  enabled,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}: UseEmbeddedAutoDepositOptions): UseEmbeddedAutoDepositResult {
  const { network } = usePlatformRuntime();
  const route =
    routeOverride ??
    getDefaultFundingRoute(getFundingRoutes(network, "deposit", defaultUsdcRouting(network)));
  const deposit = useDeposit({
    wallet,
    route,
    cctpFeeUsdc,
    flowOrigin: "receive-address",
  });
  const { mutate, reset: resetDeposit } = deposit;

  // 桥发出后停轮询：自动桥只发一次，之后到账靠 Deposit Flow（HL 账本）而非余额
  const pollEnabled = enabled && wallet !== null && deposit.isIdle;
  const address = pollEnabled && wallet ? asAddress(wallet.address) : null;
  const refetchInterval: number | false = pollEnabled ? pollIntervalMs : false;

  const usdcQuery = useWalletUsdcBalance({ address, route, refetchInterval });
  const ethQuery = useWalletNativeBalance({ address, refetchInterval });

  const usdcBalance = usdcQuery.data;
  const ethBalance = ethQuery.data;

  const feeReady = route.id === "legacy-bridge" || cctpFeeUsdc !== null;
  const stateInput = {
    usdcBalance,
    ethBalance,
    minUsdc: feeReady ? minimumDepositForRoute(route, cctpFeeUsdc) : null,
    bridgeStatus: deposit.status,
  };
  const phase = feeReady ? deriveAutoDepositPhase(stateInput) : "loading";
  const fire = feeReady && shouldFireAutoDeposit(stateInput);

  // 自动签桥：余额齐备且 idle 时触发一次（无用户事件、依赖轮询的外部数据 → 用 effect）。
  // 幂等三重保险：① shouldFire 在 mutation 离开 idle 后恒 false ② firedRef 兜底 StrictMode 双调
  // ③ pollEnabled 在非 idle 时停轮询。守卫记的是「为哪个钱包发过」：登出 / 切账户后 mutation
  // 随 key 重置，新账户不被上一个账户的守卫挡住。
  const firedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!fire || usdcBalance === undefined || address === null) return;
    if (firedForRef.current === address) return;
    firedForRef.current = address;
    mutate(usdcBalance.toFixed());
  }, [fire, usdcBalance, address, mutate]);

  const reset = () => {
    firedForRef.current = null;
    resetDeposit();
  };

  return {
    phase,
    usdcBalance,
    ethBalance,
    txHash: deposit.data?.txHash,
    error: deposit.error,
    reset,
  };
}
