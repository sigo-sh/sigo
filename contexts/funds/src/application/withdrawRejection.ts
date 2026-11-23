/**
 * withdrawRejection — 提现被用户在钱包拒签后，账户到底变没变（funds CONTEXT.md「提现落地口径」）。
 *
 * 拒签发生在 POST 之前，提现本身确定没发出；但分离账户的两步提现里，第二签被拒时第一腿
 * spot→perp 划转已经落地——这时说「Nothing was sent」是假话，壳要改讲「提现没发出、余额已划到 Perps」。
 * 只认执行器标注为「确定没提交」的拒签；结果未知 / 未标注的 4001 一律不算（fail closed，不诱导重试）。
 */
import {
  withdrawSubmissionDisposition,
  WithdrawWriteError,
} from "../domain/withdraw/WithdrawError";
import { classifyFundingError } from "./fundingError";

export type WithdrawRejection =
  /** 账户没有任何变动，可直接重试。 */
  | { readonly kind: "nothingSent" }
  /** 提现没发出，但第一腿已把 `spotToPerpUsdc` 从 spot 划到 perp（资金仍在本账户）。 */
  | { readonly kind: "transferSettled"; readonly spotToPerpUsdc: string };

/** 非「确定没提交的钱包拒签」返回 `null`。 */
export function withdrawRejection(error: unknown): WithdrawRejection | null {
  if (!(error instanceof WithdrawWriteError)) return null;
  if (withdrawSubmissionDisposition(error) !== "notSubmitted") return null;
  if (classifyFundingError(error) !== "userRejected") return null;
  return error.settledSpotToPerpUsdc === null
    ? { kind: "nothingSent" }
    : { kind: "transferSettled", spotToPerpUsdc: error.settledSpotToPerpUsdc };
}
