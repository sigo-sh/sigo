// 资金弹窗（充值 / 内部划转 / 提现）可见性 store。
// 取代原 customEvents.ts 的 window.dispatchEvent("open-deposit-dialog"/"open-withdraw-dialog") 事件总线：
// 「哪个资金弹窗开着」是壳级 UI 状态而非事件，收成 store 后 host 直接读派生 open、去掉 useEffect 订阅仪式。
// 互斥 enum 把「同一时刻只有一个 funding modal」这条不变量写进类型。
//
// 登录门控收在**打开动作**这一层（不在各触发点、也不在弹窗内）：未登录点资金入口 = 先开 Connect Wallet，
// 取消就什么都不开。收在这里是因为它是所有入口的唯一必经口——以后加新的 Deposit 按钮不会再漏判
// （store 本体仍是纯 UI 状态，auth 只进 hook 层）。
import { create } from "zustand";

import type { InternalTransferDirection } from "@sigla/funds";

import { useLoginGuardedAction } from "@/platform/auth";

export type FundingDialogKind = "deposit" | "internal-transfer" | "withdraw";

/** 合法划转方向字面量；非法值（含 React MouseEvent）一律当无预设。 */
const INTERNAL_TRANSFER_DIRECTIONS: ReadonlySet<string> = new Set([
  "spot-to-perps",
  "perps-to-spot",
]);

function asInternalTransferDirection(value: unknown): InternalTransferDirection | null {
  return typeof value === "string" && INTERNAL_TRANSFER_DIRECTIONS.has(value)
    ? (value as InternalTransferDirection)
    : null;
}

interface FundingDialogStore {
  /** 当前打开的资金弹窗；null = 都关着。 */
  active: FundingDialogKind | null;
  /** 划转方向预设（SIGLA-1282 下单区 `Transfer to Perps` 入口用）；无预设则 null，弹窗自己给默认值。 */
  internalTransferDirection: InternalTransferDirection | null;
  openDeposit: () => void;
  /**
   * 打开内部划转弹窗。可选方向只接受 `InternalTransferDirection` 字面量；
   * 其它任何值（含 onClick 直接透传的 MouseEvent）一律当无预设（SIGLA-1802）。
   */
  openInternalTransfer: (direction?: InternalTransferDirection) => void;
  openWithdraw: () => void;
  close: () => void;
}

const useFundingDialogStore = create<FundingDialogStore>()((set) => ({
  active: null,
  internalTransferDirection: null,
  openDeposit: () => set({ active: "deposit" }),
  openInternalTransfer: (direction) =>
    set({
      active: "internal-transfer",
      internalTransferDirection: asInternalTransferDirection(direction),
    }),
  openWithdraw: () => set({ active: "withdraw" }),
  close: () => set({ active: null, internalTransferDirection: null }),
}));

// -------------------- selectors --------------------
const selectOpenDeposit = (s: FundingDialogStore) => s.openDeposit;
const selectOpenInternalTransfer = (s: FundingDialogStore) => s.openInternalTransfer;
const selectOpenWithdraw = (s: FundingDialogStore) => s.openWithdraw;
const selectClose = (s: FundingDialogStore) => s.close;
const selectInternalTransferDirection = (s: FundingDialogStore) => s.internalTransferDirection;

// 参数化 selector 无法提为模块级常量（闭包 kind）；返回 boolean，只在目标弹窗 open 态翻转时重渲。
export const useFundingDialogOpen = (kind: FundingDialogKind) =>
  useFundingDialogStore((s) => s.active === kind);

/** 本次打开内部划转弹窗时预设的方向（SIGLA-1282）；弹窗 host 读它传给表单当初始值。 */
export const useInternalTransferDirection = () =>
  useFundingDialogStore(selectInternalTransferDirection);

/**
 * 资金入口的打开动作（唯一对外口，触发点直接当 onClick 用）。
 *
 * 未登录经 `useLoginGuardedAction` 先开 Connect Wallet，登录成功才开弹窗——弹一个连地址都没有的
 * 资金弹窗对用户毫无意义。登录后不等 SessionState 收敛到 Ready 就开：弹窗内自有「钱包准备中…」
 * 分支接住那段。
 */
const useOpenFundingDialog = <Args extends readonly unknown[]>(
  selectOpen: (state: FundingDialogStore) => (...args: Args) => void,
) => useLoginGuardedAction(useFundingDialogStore(selectOpen));

export const useOpenDeposit = () => useOpenFundingDialog(selectOpenDeposit);
export const useOpenInternalTransfer = () => useOpenFundingDialog(selectOpenInternalTransfer);
export const useOpenWithdraw = () => useOpenFundingDialog(selectOpenWithdraw);
export const useCloseFundingDialog = () => useFundingDialogStore(selectClose);
