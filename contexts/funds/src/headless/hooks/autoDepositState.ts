/**
 * autoDepositState — embedded 自动桥的状态派生（纯函数，可脱 React 单测）。
 *
 * `useEmbeddedAutoDeposit` 的全部分支逻辑提到这里：把「钱包余额 + 桥 mutation 状态」
 * 派生成单一 phase，并判定「此刻该不该自动发桥」。hook 只做 React glue（轮询 + effect），
 * 五态正确性与「只发一次」的幂等性在本模块纯逻辑层证明。
 */
import type BigNumber from "bignumber.js";

import type { NumericInput } from "@sigla/shared-kernel";

import { validateDepositAmount } from "../../domain/deposit/depositAmount";
import { hasEnoughGas } from "../../domain/deposit/depositGas";

/**
 * 自动桥对外暴露的状态：
 * - `loading`    余额查询未就绪
 * - `need-funds` USDC 不足最小充值额（引导先转 USDC）
 * - `need-gas`   USDC 够但 ETH 不足付 gas（引导再转 ETH）
 * - `bridging`   余额齐备、正在/即将自动签桥
 * - `submitted`  桥 tx 已发出（已写入 Deposit Flow，到账检测归 useDepositFlow）
 * - `error`      签名/发送失败
 */
export type AutoDepositPhase =
  "loading" | "need-funds" | "need-gas" | "bridging" | "submitted" | "error";

/** 桥 mutation 的状态离散值（结构上对齐 React Query mutation status，不引入其类型）。 */
export type BridgeStatus = "idle" | "pending" | "success" | "error";

export interface AutoDepositStateInput {
  /** embedded 钱包 Arbitrum USDC 余额；undefined = 查询未就绪。 */
  readonly usdcBalance: BigNumber | undefined;
  /** embedded 钱包 Arbitrum 原生 ETH 余额；undefined = 查询未就绪。 */
  readonly ethBalance: BigNumber | undefined;
  /** 最小充值额（USDC，human）。 */
  readonly minUsdc: NumericInput;
  /** 桥 transfer mutation 当前状态。 */
  readonly bridgeStatus: BridgeStatus;
}

/** USDC 余额是否达最小充值额（balance 已知且 ≥ min）。 */
function meetsMinUsdc(usdcBalance: BigNumber | undefined, minUsdc: NumericInput): boolean {
  // validateDepositAmount 对 undefined/空 返回 "empty"、低于 min 返回 "below-min"；
  // 不传 balance 上限（这里 usdcBalance 本身就是余额，无「超余额」概念）。
  return validateDepositAmount(usdcBalance, minUsdc ?? "0", undefined) === null;
}

/**
 * 把余额 + 桥状态派生成单一 phase。
 * **mutation 状态优先于余额**：桥发出后 USDC 离开钱包、余额回落，不能误判回 need-funds。
 */
export function deriveAutoDepositPhase(input: AutoDepositStateInput): AutoDepositPhase {
  const { usdcBalance, ethBalance, minUsdc, bridgeStatus } = input;

  if (bridgeStatus === "error") return "error";
  if (bridgeStatus === "success") return "submitted";
  if (bridgeStatus === "pending") return "bridging";

  if (usdcBalance === undefined || ethBalance === undefined) return "loading";
  if (!meetsMinUsdc(usdcBalance, minUsdc)) return "need-funds";
  if (!hasEnoughGas(ethBalance)) return "need-gas";
  return "bridging"; // 余额齐备、idle —— effect 即将自动签
}

/**
 * 此刻是否该自动发桥：仅当 mutation 还 idle、余额齐备时为 true。
 * 桥一旦发出（status 离开 idle）即恒 false —— 这是「只发一次」幂等性的逻辑根。
 */
export function shouldFireAutoDeposit(input: AutoDepositStateInput): boolean {
  const { usdcBalance, ethBalance, minUsdc, bridgeStatus } = input;
  if (bridgeStatus !== "idle") return false;
  if (usdcBalance === undefined || ethBalance === undefined) return false;
  if (!meetsMinUsdc(usdcBalance, minUsdc)) return false;
  return hasEnoughGas(ethBalance);
}

export interface AutoDepositArmingInput {
  /** 充值入口（弹窗）此刻是否打开。 */
  readonly open: boolean;
  /** 当前 master 账户地址；null = 已登出 / 未就绪。 */
  readonly account: string | null;
}

/**
 * 自动桥轮询的武装状态推进（ADR-0155 决策 5）：返回「已为哪个账户武装」，null = 未武装。
 *
 * - 入口第一次打开即为当前账户武装；关掉入口后保持——用户关了弹窗再往收款地址转钱，桥照样发出。
 * - 登出 / 切到别的账户即解除；换回原账户也不会自动恢复，要重新打开入口。
 * - 「桥已发出」不在这里解除：发出后 `useEmbeddedAutoDeposit` 的 mutation 离开 idle，自己停轮询。
 */
export function nextAutoDepositArmedAccount(
  armedAccount: string | null,
  { open, account }: AutoDepositArmingInput,
): string | null {
  const current = account === null ? null : account.toLowerCase();
  if (current === null) return null;
  if (open) return current;
  return armedAccount === current ? armedAccount : null;
}
