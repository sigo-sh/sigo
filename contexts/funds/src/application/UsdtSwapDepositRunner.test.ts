import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import type { UsdtSwapDepositProgress } from "../domain/usdt-swap/UsdtSwapDepositProgress";
import type { UsdtSwapQuote } from "../domain/usdt-swap/UsdtSwapQuote";
import { UsdtSwapQuoteError } from "../infrastructure/usdt-swap/LifiQuoteReader";
import {
  retryUsdtSwapDeposit,
  runUsdtSwapDeposit,
  type UsdtSwapDepositPorts,
} from "./UsdtSwapDepositRunner";

const SPENDER = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const APPROVE_HASH = `0x${"a".repeat(64)}` as const;
const SWAP_HASH = `0x${"b".repeat(64)}` as const;

const QUOTE: UsdtSwapQuote = {
  fromAmountUnits: 10_000_000n,
  toAmountUsdc: "9.97",
  toAmountMinUsdc: "9.92",
  slippage: "0.005",
  approvalAddress: SPENDER,
  transaction: { to: SPENDER, data: "0x4666fc80", chainId: 42161, gas: "0x2d9aa2" },
};

const INSTANT = { attempts: 2, delay: async () => undefined };

function makePorts(overrides: Partial<UsdtSwapDepositPorts> = {}) {
  const usdcBalances = [new BigNumber("1"), new BigNumber("10.95")];
  const ports: UsdtSwapDepositPorts = {
    fetchQuote: vi.fn().mockResolvedValue(QUOTE),
    readAllowance: vi.fn().mockResolvedValue(0n),
    sendApprove: vi.fn().mockResolvedValue(APPROVE_HASH),
    sendSwap: vi.fn().mockResolvedValue(SWAP_HASH),
    waitForReceipt: vi.fn().mockResolvedValue("success"),
    readUsdcBalance: vi.fn(() => Promise.resolve(usdcBalances.shift() ?? new BigNumber("10.95"))),
    deposit: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return ports;
}

async function run(
  ports: UsdtSwapDepositPorts,
  depositMinimumUsdc: string | null = "5",
  acceptedMinimumUsdc = "9.92",
) {
  const history: UsdtSwapDepositProgress[] = [];
  const final = await runUsdtSwapDeposit(ports, {
    depositMinimumUsdc,
    acceptedMinimumUsdc,
    onProgress: (progress) => history.push(progress),
    balancePolicy: INSTANT,
  });
  return { final, history };
}

describe("runUsdtSwapDeposit — 成功路径", () => {
  it("approve 只批本笔精确 fromAmount，随后 swap，再以钱包 USDC 增量执行 deposit", async () => {
    const ports = makePorts();

    const { final, history } = await run(ports);

    expect(ports.sendApprove).toHaveBeenCalledWith(SPENDER, 10_000_000n);
    expect(ports.sendSwap).toHaveBeenCalledWith(QUOTE.transaction);
    // 余额 1 → 10.95：deposit 金额是实测增量，不是 quote 预估的 9.97
    expect(ports.deposit).toHaveBeenCalledWith("9.95");
    expect(final).toMatchObject({
      approve: "done",
      swap: "done",
      deposit: "done",
      receivedUsdc: "9.95",
      failure: null,
    });
    expect(history.map(({ approve, swap, deposit }) => [approve, swap, deposit])).toEqual([
      ["pending", "idle", "idle"],
      ["done", "pending", "idle"],
      ["done", "done", "pending"],
      ["done", "done", "done"],
    ]);
  });

  it("allowance 已足额 ⇒ 不发 approve，approve 发布为 skipped", async () => {
    const ports = makePorts({ readAllowance: vi.fn().mockResolvedValue(10_000_000n) });

    const { final } = await run(ports);

    expect(ports.sendApprove).not.toHaveBeenCalled();
    expect(final).toMatchObject({ approve: "skipped", deposit: "done" });
  });

  it("allowance 不足（哪怕只差 1 unit）⇒ 仍按精确额度重批，绝不无限授权", async () => {
    const ports = makePorts({ readAllowance: vi.fn().mockResolvedValue(9_999_999n) });

    await run(ports);

    expect(ports.sendApprove).toHaveBeenCalledWith(SPENDER, 10_000_000n);
  });
});

describe("runUsdtSwapDeposit — quote 阶段零签名 fail closed", () => {
  it.each([
    ["LI.FI 不可达", new UsdtSwapQuoteError("unavailable", "down"), "unavailable"],
    ["quote 被 ACL 拒收", new UsdtSwapQuoteError("invalid", "tampered"), "invalid"],
    ["未知错误", new Error("boom"), "unavailable"],
  ] as const)("%s ⇒ quote/%s", async (_label, error, reason) => {
    const ports = makePorts({ fetchQuote: vi.fn().mockRejectedValue(error) });

    const { final } = await run(ports);

    expect(final.failure).toEqual({ step: "quote", reason });
    expect(ports.sendApprove).not.toHaveBeenCalled();
    expect(ports.sendSwap).not.toHaveBeenCalled();
  });

  it.each([
    ["最坏到手额低于 deposit 最小额", "10"],
    ["deposit 最小额未知", null],
  ])("%s ⇒ output-below-deposit-minimum", async (_label, minimum) => {
    const ports = makePorts();

    const { final } = await run(ports, minimum);

    expect(final.failure).toEqual({ step: "quote", reason: "output-below-deposit-minimum" });
    expect(ports.readAllowance).not.toHaveBeenCalled();
  });
});

describe("runUsdtSwapDeposit — 执行时重取的 quote 走坏", () => {
  it("新 quote 预计到手额低于用户确认时的最少到手额 ⇒ price-moved，零签名", async () => {
    const ports = makePorts();

    const { final } = await run(ports, "5", "9.98");

    expect(final.failure).toEqual({ step: "quote", reason: "price-moved" });
    expect(ports.readAllowance).not.toHaveBeenCalled();
  });

  it("新 quote 仍在用户接受的滑点区间内 ⇒ 照常执行", async () => {
    const ports = makePorts();

    const { final } = await run(ports, "5", "9.97");

    expect(final.deposit).toBe("done");
  });
});

describe("runUsdtSwapDeposit — approve / swap 失败", () => {
  it("approve 被拒签 ⇒ approve failed/not-submitted，不发 swap", async () => {
    const ports = makePorts({ sendApprove: vi.fn().mockRejectedValue({ code: 4001 }) });

    const { final } = await run(ports);

    expect(final).toMatchObject({ approve: "failed", swap: "idle" });
    expect(final.failure).toMatchObject({ step: "approve", reason: "not-submitted" });
    expect(ports.sendSwap).not.toHaveBeenCalled();
  });

  it.each([
    ["回滚", vi.fn().mockResolvedValue("reverted"), "reverted"],
    ["receipt 读不到", vi.fn().mockRejectedValue(new Error("timeout")), "unconfirmed"],
  ])("approve %s ⇒ approve failed/%s", async (_label, waitForReceipt, reason) => {
    const ports = makePorts({ waitForReceipt });

    const { final } = await run(ports);

    expect(final.failure).toEqual({ step: "approve", reason });
    expect(ports.sendSwap).not.toHaveBeenCalled();
  });

  it("swap 被拒签 ⇒ swap failed/not-submitted，不 deposit", async () => {
    const ports = makePorts({ sendSwap: vi.fn().mockRejectedValue({ code: 4001 }) });

    const { final } = await run(ports);

    expect(final).toMatchObject({ approve: "done", swap: "failed", deposit: "idle" });
    expect(final.failure).toMatchObject({ step: "swap", reason: "not-submitted" });
    expect(ports.deposit).not.toHaveBeenCalled();
  });

  it.each([
    ["回滚", "reverted" as const],
    ["receipt 读不到", "unconfirmed" as const],
  ])("swap %s ⇒ swap failed/%s，不 deposit", async (_label, reason) => {
    const waitForReceipt = vi
      .fn()
      .mockResolvedValueOnce("success")
      .mockImplementationOnce(() =>
        reason === "reverted" ? Promise.resolve("reverted") : Promise.reject(new Error("timeout")),
      );
    const ports = makePorts({ waitForReceipt });

    const { final } = await run(ports);

    expect(final.failure).toEqual({ step: "swap", reason });
    expect(ports.deposit).not.toHaveBeenCalled();
  });

  it("swap 发送失败但不能证明没广播（非拒签类错误）⇒ unconfirmed，不许整条重来", async () => {
    const ports = makePorts({ sendSwap: vi.fn().mockRejectedValue(new Error("invalid tx hash")) });

    const { final } = await run(ports);

    expect(final.failure).toMatchObject({ step: "swap", reason: "unconfirmed" });
    expect(ports.deposit).not.toHaveBeenCalled();
  });

  it("余额增量不足 quote 最少到手额（无关小额入账）⇒ 不当成产出，swap unconfirmed", async () => {
    const balances = [new BigNumber("1"), new BigNumber("1.5")];
    const ports = makePorts({
      readUsdcBalance: vi.fn(() => Promise.resolve(balances.shift() ?? new BigNumber("1.5"))),
    });

    const { final } = await run(ports);

    expect(final.failure).toEqual({ step: "swap", reason: "unconfirmed" });
    expect(ports.deposit).not.toHaveBeenCalled();
  });

  it("swap 已上链但钱包 USDC 余额未见增量 ⇒ swap unconfirmed，不拿 quote 预估额去 deposit", async () => {
    const ports = makePorts({ readUsdcBalance: vi.fn().mockResolvedValue(new BigNumber("1")) });

    const { final } = await run(ports);

    expect(final.failure).toEqual({ step: "swap", reason: "unconfirmed" });
    expect(final.receivedUsdc).toBeNull();
    expect(ports.deposit).not.toHaveBeenCalled();
  });
});

describe("swap 成功 deposit 失败 ⇒ 资金是钱包 USDC，可单独重试 deposit", () => {
  it("deposit 失败保留 receivedUsdc；retry 只重发 deposit，不重走 approve / swap", async () => {
    const deposit = vi.fn().mockRejectedValueOnce({ code: 4001 }).mockResolvedValueOnce(undefined);
    const ports = makePorts({ deposit });

    const { final: failed } = await run(ports);

    expect(failed).toMatchObject({
      swap: "done",
      deposit: "failed",
      receivedUsdc: "9.95",
      failure: { step: "deposit", reason: "not-submitted" },
    });

    const history: UsdtSwapDepositProgress[] = [];
    const retried = await retryUsdtSwapDeposit(ports, failed, (progress) => history.push(progress));

    expect(deposit).toHaveBeenLastCalledWith("9.95");
    expect(ports.sendApprove).toHaveBeenCalledTimes(1);
    expect(ports.sendSwap).toHaveBeenCalledTimes(1);
    expect(history.map((progress) => progress.deposit)).toEqual(["pending", "done"]);
    expect(retried).toMatchObject({ deposit: "done", failure: null });
  });

  it("deposit 发送失败但可能已广播 ⇒ unconfirmed，不给重试（防同一笔 USDC 充两次）", async () => {
    const ports = makePorts({ deposit: vi.fn().mockRejectedValue(new Error("socket hang up")) });

    const { final } = await run(ports);

    expect(final.failure).toMatchObject({ step: "deposit", reason: "unconfirmed" });
    const onProgress = vi.fn();
    await expect(retryUsdtSwapDeposit(ports, final, onProgress)).resolves.toBe(final);
    expect(ports.deposit).toHaveBeenCalledTimes(1);
  });

  it("非 deposit 失败态调用 retry ⇒ 原样返回，零副作用", async () => {
    const ports = makePorts({ sendSwap: vi.fn().mockRejectedValue(new Error("x")) });
    const { final } = await run(ports);
    const onProgress = vi.fn();

    await expect(retryUsdtSwapDeposit(ports, final, onProgress)).resolves.toBe(final);
    expect(ports.deposit).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });
});
