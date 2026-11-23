import type {
  KillSwitch,
  TradingPolicy,
  TradingPolicyDimension,
} from "../../entities/tradingPolicy";

// 交易策略的线上契约（SIGLA-1833）：`GET / PUT /trading-policy`、`POST /trading-policy/kill-switch`。经 `.` 门进两壳。
//
// 调松（切闸内自动、调高额度 / 预算 / 价格保护 / 杠杆、扩白名单）与解除 kill switch 只在手机会话；Web / 桌面提交调松回 403
// `PHONE_REQUIRED`，`canLoosen` 告诉壳该不该给编辑入口。收紧与拉下 kill switch 三端都能。

export interface TradingPolicyView {
  readonly policy: TradingPolicy;
  readonly killSwitch: KillSwitch;
  readonly updatedAt: string | null;
  /** 新所有者的默认（壳「恢复默认」/ 对照用）。 */
  readonly defaults: TradingPolicy;
  /** 本会话能否调松 / 解除 kill switch（= 手机会话）。 */
  readonly canLoosen: boolean;
  /** bot 交易网络（HL active 委托网络）上的当日用量；没有委托 = null。 */
  readonly usage: TradingUsageView | null;
}

export interface TradingUsageView {
  readonly network: "mainnet" | "testnet";
  /** UTC 日界。 */
  readonly day: string;
  readonly dailyNotionalUsd: string;
  readonly dailyActions: number;
}

/** `PUT /trading-policy` 的失败体：422 = 形状 / 越过平台上限；403 = 调松要手机。 */
export type TradingPolicyWriteError =
  | {
      readonly error: "INVALID_POLICY";
      readonly field: string | null;
      readonly message: string;
    }
  | { readonly error: "PHONE_REQUIRED"; readonly loosened: readonly TradingPolicyDimension[] };
