import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  readUnitGeneratedAddress,
  readUnitOperations,
  readUnitVendorQuotes,
} from "./HyperUnitCapabilityReader";

const API = "https://api.hyperunit-testnet.xyz/";
const USER = "0x0000000000000000000000000000000000000abc" as Address;

function textGetter(body: string) {
  return vi.fn(async () => body);
}

describe("readUnitVendorQuotes", () => {
  it("费用取人类可读的 `*-fee-in-units`，不取最小单位整数（sats / wei），且保成字符串不落 number", async () => {
    // 2026-09-27 testnet `/v2/estimate-fees` bitcoin 档逐字（SIGLA-877 simulator 实拍发现裸
    // `withdrawalFee: 715` 是 sats，被当 BTC 印成「~715 BTC」）。
    const request = textGetter(
      '{"bitcoin":{"deposit-fee-in-units":0.0000232486661023,"deposit-fee-rate-sats-per-vb":8,' +
        '"deposit-size-v-bytes":113,"depositEta":"31m","depositFee":2324,' +
        '"withdrawal-fee-in-units":0.00000715,"withdrawal-fee-rate-sats-per-vb":5,' +
        '"withdrawal-size-v-bytes":143,"withdrawalEta":"14m","withdrawalFee":715}}',
    );

    const quotes = await readUnitVendorQuotes(API, request);

    expect(request).toHaveBeenCalledWith("https://api.hyperunit-testnet.xyz/v2/estimate-fees");
    expect(quotes.quotes.get("bitcoin")).toEqual({
      depositFee: "0.0000232486661023",
      withdrawalFee: "0.00000715",
      depositEta: "31m",
      withdrawalEta: "14m",
    });
  });

  it("纯 ERC-20 档（base-erc20 / ethereum-erc20）用 kebab-case erc20- 前缀字段（无驼峰变体，2026-09-26 实测）", async () => {
    const quotes = await readUnitVendorQuotes(
      API,
      textGetter(
        '{"base-erc20":{"erc20-deposit-eta":"6m","erc20-deposit-fee":466568143465006,' +
          '"erc20-deposit-fee-in-units":0.000466568143465,"erc20-withdrawal-eta":"4m",' +
          '"erc20-withdrawal-fee":24379092928764,"erc20-withdrawal-fee-in-units":0.0000243790929288}}',
      ),
    );

    expect(quotes.quotes.get("base-erc20")).toMatchObject({
      depositFee: "0.000466568143465",
      depositEta: "6m",
      withdrawalFee: "0.0000243790929288",
      withdrawalEta: "4m",
    });
  });

  it("只有最小单位整数、没有 `*-fee-in-units` ⇒ 丢掉该 network（fail closed，不拿 sats 冒充资产单位）", async () => {
    const quotes = await readUnitVendorQuotes(
      API,
      textGetter(
        '{"bitcoin":{"depositFee":2324,"withdrawalFee":715,"depositEta":"31m","withdrawalEta":"14m"}}',
      ),
    );

    expect(quotes.quotes.size).toBe(0);
  });

  it("字段缺一格就丢掉该 network——不填默认值，交给 resolver 判 chain-not-quoted", async () => {
    const quotes = await readUnitVendorQuotes(
      API,
      textGetter(JSON.stringify({ solana: { depositFee: 1, depositEta: "1m" } })),
    );

    expect(quotes.quotes.size).toBe(0);
  });

  it("响应不是对象直接抛", async () => {
    await expect(readUnitVendorQuotes(API, textGetter("[]"))).rejects.toThrow(
      "Invalid HyperUnit estimate-fees response",
    );
  });
});

describe("readUnitGeneratedAddress", () => {
  it("按 src/dst/asset/addr 组 URL，只取 address / status（签名不读，ADR-0146）", async () => {
    const request = textGetter(
      JSON.stringify({
        address: "bc1qexample",
        status: "OK",
        signatures: { "node-1": "sig-1", "field-node": "sig-2", bogus: null },
      }),
    );

    const generated = await readUnitGeneratedAddress(
      API,
      {
        sourceChain: "bitcoin",
        destinationChain: "hyperliquid",
        asset: "btc",
        destinationAddress: USER,
      },
      request,
    );

    expect(request).toHaveBeenCalledWith(
      `https://api.hyperunit-testnet.xyz/gen/bitcoin/hyperliquid/btc/${USER}`,
    );
    expect(generated).toEqual({
      address: "bc1qexample",
      status: "OK",
    });
  });

  it("缺 address / status 直接抛，不产出半个地址", async () => {
    await expect(
      readUnitGeneratedAddress(
        API,
        {
          sourceChain: "bitcoin",
          destinationChain: "hyperliquid",
          asset: "btc",
          destinationAddress: USER,
        },
        textGetter(JSON.stringify({ status: "OK" })),
      ),
    ).rejects.toThrow("Invalid HyperUnit address response");
  });
});

describe("readUnitOperations", () => {
  it("归一化 operation 并保留字符串金额", async () => {
    const operations = await readUnitOperations(
      API,
      USER,
      textGetter(
        JSON.stringify({
          operations: [
            {
              operationId: "op-1",
              state: "done",
              asset: "BTC",
              sourceChain: "bitcoin",
              destinationChain: "hyperliquid",
              sourceAmount: 0.00030000000000000003,
              destinationFeeAmount: 0.00002,
              sourceTxHash: "hash",
              destinationTxHash: "",
              opCreatedAt: "2026-09-01T00:00:00Z",
            },
            { operationId: "broken" },
          ],
        }),
      ),
    );

    expect(operations).toEqual([
      {
        operationId: "op-1",
        state: "done",
        asset: "BTC",
        sourceChain: "bitcoin",
        destinationChain: "hyperliquid",
        sourceAmount: "0.00030000000000000003",
        destinationFeeAmount: "0.00002",
        sourceTxHash: "hash",
        destinationTxHash: "",
        opCreatedAt: "2026-09-01T00:00:00Z",
      },
    ]);
  });

  it("没有 operations 数组就抛", async () => {
    await expect(readUnitOperations(API, USER, textGetter("{}"))).rejects.toThrow(
      "Invalid HyperUnit operations response",
    );
  });
});
