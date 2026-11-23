import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { fetchAcrossHyperliquidTransfers } from "./AcrossBridgeTransfersReader";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

describe("fetchAcrossHyperliquidTransfers", () => {
  it("解析 out 方向记录（testnet 实测字段形状）", async () => {
    const request = async () => [
      {
        depositTxnRef: null,
        fillTxnRef: "0xd190fcff24285668d30a042b58da2e01040014e4bf2b753a7559a851e32c3053",
        originChainId: 998,
        destinationChainId: 421614,
        nonce: "1791617802745",
        destinationBlockTimestamp: "2026-10-10T07:39:23.978Z",
      },
    ];
    const records = await fetchAcrossHyperliquidTransfers(
      "https://dev.indexer.api.across.to",
      "out",
      USER,
      request,
    );
    expect(records).toEqual([
      {
        nonce: "1791617802745",
        originChainId: 998,
        destinationChainId: 421614,
        depositTxnRef: null,
        fillTxnRef: "0xd190fcff24285668d30a042b58da2e01040014e4bf2b753a7559a851e32c3053",
      },
    ]);
  });

  it("地址传入请求前转小写", async () => {
    let seenParams: Record<string, string> | undefined;
    const request = async (_url: string, params: Record<string, string>) => {
      seenParams = params;
      return [];
    };
    await fetchAcrossHyperliquidTransfers(
      "https://dev.indexer.api.across.to",
      "in",
      "0x7FEA6971Eb1663623690Edbb779a05DD9440d824" as Address,
      request,
    );
    expect(seenParams).toEqual({
      direction: "in",
      user: "0x7fea6971eb1663623690edbb779a05dd9440d824",
    });
  });

  it("响应不是数组时交空数组，不抛错（AC4：第三方 API 异常不白屏）", async () => {
    const records = await fetchAcrossHyperliquidTransfers(
      "https://dev.indexer.api.across.to",
      "out",
      USER,
      async () => ({ error: "boom" }),
    );
    expect(records).toEqual([]);
  });

  it("单条记录缺 nonce（非字符串）时该条丢弃，其余正常保留", async () => {
    const request = async () => [
      { nonce: 123, originChainId: 1, destinationChainId: null },
      {
        nonce: "456",
        originChainId: null,
        destinationChainId: 42161,
        depositTxnRef: null,
        fillTxnRef: null,
      },
    ];
    const records = await fetchAcrossHyperliquidTransfers(
      "https://indexer.api.across.to",
      "out",
      USER,
      request,
    );
    expect(records).toEqual([
      {
        nonce: "456",
        originChainId: null,
        destinationChainId: 42161,
        depositTxnRef: null,
        fillTxnRef: null,
      },
    ]);
  });
});
