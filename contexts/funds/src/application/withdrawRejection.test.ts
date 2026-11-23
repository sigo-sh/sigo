import { describe, expect, it } from "vitest";

import { InvalidWithdrawAmountError, WithdrawWriteError } from "../domain/withdraw/WithdrawError";
import { withdrawRejection } from "./withdrawRejection";

const userRejected = () => Object.assign(new Error("User rejected the request"), { code: 4001 });

describe("withdrawRejection", () => {
  it("钱包拒签（签名前）⇒ nothingSent", () => {
    const error = new WithdrawWriteError("preDispatch", "rejected", { cause: userRejected() });

    expect(withdrawRejection(error)).toEqual({ kind: "nothingSent" });
  });

  it("分离账户第二签被拒：提现没发出，但第一腿 spot→perp 已落地 ⇒ transferSettled 带划转额", () => {
    const error = new WithdrawWriteError("preDispatch", "rejected", {
      cause: userRejected(),
      settledSpotToPerpUsdc: "12.5",
    });

    expect(withdrawRejection(error)).toEqual({ kind: "transferSettled", spotToPerpUsdc: "12.5" });
  });

  it("结果未知的失败即使带 4001 也不讲成拒签（fail closed，不诱导重试）", () => {
    const error = new WithdrawWriteError("ambiguous", "network", { cause: userRejected() });

    expect(withdrawRejection(error)).toBeNull();
  });

  it("未标注落地口径的 4001 按结果未知处理 ⇒ null", () => {
    expect(withdrawRejection(userRejected())).toBeNull();
  });

  it("非拒签的确定失败（HL 拒绝 / 金额非法）⇒ null", () => {
    expect(
      withdrawRejection(new WithdrawWriteError("rejected", "Insufficient balance")),
    ).toBeNull();
    expect(withdrawRejection(new InvalidWithdrawAmountError("1", "0", "exceeds-max"))).toBeNull();
  });
});
