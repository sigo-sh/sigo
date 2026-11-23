/**
 * runTrackedWrite —— 交易写编排的边界测试（ADR-0215 决策 2）。用玩具分类器（outcome 字符串即
 * status）与真账本跑：预检、失败三分、签名者、未决登记、后台回读结案、Chase 孤儿腿先于 await 登记。
 * 各 context 只再测自己的写目标 / 分类器 / 回读接线。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { asAddress, type Cloid } from "@sigla/shared-kernel";

import type { TradingWriteReceiptStatus } from "../domain/trading-write/tradingWriteReceipt";
import { runTrackedWrite, settleTradingWrite, type WriteSettlement } from "./trackedWrite";
import { UnresolvedWriteAttempts } from "./UnresolvedWriteAttempts";

const SIGNER = asAddress("0x2222222222222222222222222222222222222222");
const CLOID = "0x00000000000000000000000000000001" as Cloid;
const TARGET = "perps:ticket:BTC:buy";

type Raw = TradingWriteReceiptStatus;
interface ToyReceipt {
  readonly status: TradingWriteReceiptStatus;
  readonly settlement: WriteSettlement<Raw>;
}

function classify(settlement: WriteSettlement<Raw>): ToyReceipt {
  const status =
    settlement.kind === "outcome"
      ? settlement.outcome
      : settlement.kind === "failed"
        ? settlement.failure === "preDispatch"
          ? "notSent"
          : settlement.failure === "rejected"
            ? "rejected"
            : "unknown"
        : "notSent";
  return { status, settlement };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const writer = { signerAddress: vi.fn(async () => SIGNER) };

function setup() {
  const ledger = new UnresolvedWriteAttempts(undefined);
  return { ledger, unresolved: { ledger, target: TARGET } };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("runTrackedWrite 预检与失败分类", () => {
  it("离线不调写口", async () => {
    const submit = vi.fn(async (): Promise<Raw> => "accepted");
    const receipt = await runTrackedWrite({ isOnline: () => false, writer, submit, classify });
    expect(receipt.settlement).toEqual({ kind: "offline" });
    expect(submit).not.toHaveBeenCalled();
  });

  it("写口缺席 ⇒ unavailable，不发请求", async () => {
    const submit = vi.fn(async (): Promise<Raw> => "accepted");
    const receipt = await runTrackedWrite({
      isOnline: () => true,
      writer: undefined,
      submit,
      classify,
    });
    expect(receipt.settlement).toEqual({ kind: "unavailable" });
    expect(submit).not.toHaveBeenCalled();
  });

  it("抛错经 failureOf 三分并带原文与签名者；读不到签名者按 null、不吞结果", async () => {
    const error = new Error("boom");
    const receipt = await runTrackedWrite({
      isOnline: () => true,
      writer: { signerAddress: () => Promise.reject(new Error("no signer")) },
      submit: () => Promise.reject(error),
      classify,
      failureOf: () => "rejected",
    });
    expect(receipt.settlement).toEqual({
      kind: "failed",
      failure: "rejected",
      message: "boom",
      signedBy: null,
    });
  });

  it("回包带签名者交分类器", async () => {
    const receipt = await runTrackedWrite({
      isOnline: () => true,
      writer,
      submit: async (): Promise<Raw> => "accepted",
      classify,
    });
    expect(receipt.settlement).toEqual({ kind: "outcome", outcome: "accepted", signedBy: SIGNER });
  });
});

describe("runTrackedWrite 未决写尝试", () => {
  it("回执非 unknown 不登记", async () => {
    const { ledger, unresolved } = setup();
    await runTrackedWrite({
      isOnline: () => true,
      writer,
      submit: async (): Promise<Raw> => "rejected",
      classify,
      unresolved,
    });
    expect(ledger.isUnresolved(TARGET)).toBe(false);
  });

  it("unknown 登记并记下 cloid；后台回读得出结论即解锁，仍不明留锁", async () => {
    const { ledger, unresolved } = setup();
    const concluded = deferred<boolean>();
    await runTrackedWrite({
      isOnline: () => true,
      writer,
      submit: async (): Promise<Raw> => "unknown",
      classify,
      unresolved,
      cloidsOf: () => [CLOID],
      readBack: () => concluded.promise,
    });
    expect(ledger.isUnresolved(TARGET)).toBe(true);
    expect(ledger.latestCloid(TARGET)).toBe(CLOID);
    concluded.resolve(true);
    await concluded.promise;
    await Promise.resolve();
    expect(ledger.isUnresolved(TARGET)).toBe(false);
  });

  it("回读仍不明或失败 ⇒ 留锁", async () => {
    const { ledger, unresolved } = setup();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runTrackedWrite({
      isOnline: () => true,
      writer,
      submit: async (): Promise<Raw> => "unknown",
      classify,
      unresolved,
      readBack: () => Promise.reject(new Error("read failed")),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ledger.isUnresolved(TARGET)).toBe(true);
  });

  it("晚到的回读解不掉同一目标上更新的未决", async () => {
    const { ledger, unresolved } = setup();
    const late = deferred<boolean>();
    await runTrackedWrite({
      isOnline: () => true,
      writer,
      submit: async (): Promise<Raw> => "unknown",
      classify,
      unresolved,
      readBack: () => late.promise,
    });
    ledger.resolve(TARGET); // 用户已核实
    ledger.register(TARGET); // 又一次结果不明
    late.resolve(true);
    await late.promise;
    await Promise.resolve();
    expect(ledger.isUnresolved(TARGET)).toBe(true);
  });

  it("readBack 返回 undefined ⇒ 只登记不回读（票据只走显式重查）", async () => {
    const { ledger, unresolved } = setup();
    await runTrackedWrite({
      isOnline: () => true,
      writer,
      submit: async (): Promise<Raw> => "unknown",
      classify,
      unresolved,
      readBack: () => undefined,
    });
    expect(ledger.isUnresolved(TARGET)).toBe(true);
  });

  it("抛错落 unknown ⇒ 无身份登记（只能等用户核实）", async () => {
    const { ledger, unresolved } = setup();
    await runTrackedWrite({
      isOnline: () => true,
      writer,
      submit: () => Promise.reject(new Error("Failed to fetch")),
      classify,
      failureOf: () => "ambiguous",
      unresolved,
    });
    expect(ledger.isUnresolved(TARGET)).toBe(true);
    expect(ledger.latestCloid(TARGET)).toBeUndefined();
  });

  it("孤儿腿（注入的 orphanCloidOf 认出）先于任何 await 登记（带 cloid），看守按 cloid 结案；不重复登记", async () => {
    const { ledger, unresolved } = setup();
    const signer = deferred<typeof SIGNER>();
    // 替身孤儿腿错误：account 不认具体错误类型，只认调用方注入的识别函数（Chase 注入 kernel `chaseOrphanCloidOf`）
    const orphan = Object.assign(new Error("timeout"), { orphanCloid: CLOID });
    const pending = runTrackedWrite({
      isOnline: () => true,
      writer: { signerAddress: () => signer.promise },
      submit: () => Promise.reject(orphan),
      classify,
      failureOf: () => "ambiguous",
      unresolved,
      orphanCloidOf: (error) => (error === orphan ? orphan.orphanCloid : undefined),
    });
    // 签名者还没读到：孤儿腿已登记
    await Promise.resolve();
    await Promise.resolve();
    expect(ledger.latestCloid(TARGET)).toBe(CLOID);
    signer.resolve(SIGNER);
    await pending;
    ledger.concludeCloid(CLOID);
    expect(ledger.isUnresolved(TARGET)).toBe(false);
  });
});

describe("settleTradingWrite", () => {
  it("单腿：回包 / 抛错收成分类器输入", async () => {
    await expect(settleTradingWrite(writer, async () => "accepted")).resolves.toEqual({
      kind: "outcome",
      outcome: "accepted",
      signedBy: SIGNER,
    });
    await expect(
      settleTradingWrite(
        writer,
        () => Promise.reject(new Error("x")),
        () => "preDispatch",
      ),
    ).resolves.toEqual({ kind: "failed", failure: "preDispatch", message: "x", signedBy: SIGNER });
  });
});
