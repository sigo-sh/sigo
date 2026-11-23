import { describe, expect, it } from "vitest";

import type { FundingRoute } from "../FundingRoute";
import { withdrawalFlowIntentFor } from "./withdrawalFlowIntent";

const MASTER = "0x7FEA6971EB1663623690EDBB779A05DD9440D824";
const DESTINATION = "0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B";
const SELF = { master: MASTER, destination: MASTER };

describe("withdrawalFlowIntentFor", () => {
  it("CCTP：手续费上限取提交时读到的 Circle maxFee，目的地址小写", () => {
    const route = { id: "cctp", asset: "USDC" } as FundingRoute;
    expect(withdrawalFlowIntentFor(route, "7", "0.2", SELF)).toEqual({
      amount: "7",
      asset: "USDC",
      targetNetwork: "arbitrum",
      routeId: "cctp",
      master: MASTER.toLowerCase(),
      destination: MASTER.toLowerCase(),
      maxFeeUsdc: "0.2",
    });
  });

  it("金额按执行器同一规则量化（6 位向下截断），结果未知时账本核实才能精确比对", () => {
    const route = { id: "cctp", asset: "USDC" } as FundingRoute;
    expect(withdrawalFlowIntentFor(route, "7.1234569", "0.2", SELF)?.amount).toBe("7.123456");
  });

  it("Legacy：手续费上限取路线固定 fee", () => {
    const route = {
      id: "legacy-bridge",
      asset: "USDC",
      withdraw: { kind: "legacy-withdraw3", feeUsdc: "1" },
    } as FundingRoute;
    expect(withdrawalFlowIntentFor(route, "6", null, SELF)).toMatchObject({
      routeId: "legacy-bridge",
      maxFeeUsdc: "1",
    });
  });

  it("CCTP 读不到 fee ⇒ 不建 Flow（不拿 0 当手续费上限）", () => {
    const route = { id: "cctp", asset: "USDC" } as FundingRoute;
    expect(withdrawalFlowIntentFor(route, "7", null, SELF)).toBeNull();
  });

  it("HyperEVM：目标网络 HyperEVM、不扣 USDC（上限 0），金额按 Core↔EVM 可表示位数向下截断", () => {
    const route = {
      id: "hyperevm",
      asset: "USDC",
      coreEvmAsset: { transferableDecimals: 6 },
    } as FundingRoute;
    expect(withdrawalFlowIntentFor(route, "1.0000019", null, SELF)).toEqual({
      amount: "1.000001",
      asset: "USDC",
      targetNetwork: "hyperevm",
      routeId: "hyperevm",
      master: MASTER.toLowerCase(),
      destination: MASTER.toLowerCase(),
      maxFeeUsdc: "0",
    });
    expect(withdrawalFlowIntentFor(route, "abc", null, SELF)).toBeNull();
  });

  it("Arbitrum 路线：目的地址与 master 分开记（ADR-0160），均小写", () => {
    const route = { id: "cctp", asset: "USDC" } as FundingRoute;
    expect(
      withdrawalFlowIntentFor(route, "7", "0.2", { master: MASTER, destination: DESTINATION }),
    ).toMatchObject({ master: MASTER.toLowerCase(), destination: DESTINATION.toLowerCase() });
  });

  it("HyperEVM 路线协议上只能到自身地址：目的地恒为 master，忽略传入的其它地址", () => {
    const route = {
      id: "hyperevm",
      asset: "USDC",
      coreEvmAsset: { transferableDecimals: 6 },
    } as FundingRoute;
    expect(
      withdrawalFlowIntentFor(route, "1", null, { master: MASTER, destination: DESTINATION })
        ?.destination,
    ).toBe(MASTER.toLowerCase());
  });
});
