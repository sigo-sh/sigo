import { describe, expect, it } from "vitest";

import {
  deploymentOverrideDenials,
  type DeploymentOverride,
  type DeploymentWriteFacts,
} from "./deploymentOverrideGate";

// 部署覆盖层（SIGLA-2042，spec §11.2、§12 第 3 / 11 条）：策略部署来源的写在所有者那层之外多查本部署的约束，只能更严——所有者的闸
// 照常跑，这一层只会多拒。币每种写都查；名义、杠杆、逐仓只查会加风险的写（开仓、调杠杆）——只减仓的写亏损后名义必然超「权益 ×
// 杠杆」，查了就平不掉仓。用来兜住引擎 bug，读不到就拒。

const OVERRIDE: DeploymentOverride = { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "300" };
const OPEN: DeploymentWriteFacts = {
  coin: "BTC",
  riskReducing: false,
  notionalUsd: "250",
  leverage: 3,
  isolated: true,
};
const CLOSE: DeploymentWriteFacts = { coin: "BTC", riskReducing: true };

describe("deploymentOverrideDenials", () => {
  it("都在本部署的约束内：不拒", () => {
    expect(deploymentOverrideDenials(OVERRIDE, OPEN)).toEqual([]);
    expect(deploymentOverrideDenials(OVERRIDE, CLOSE)).toEqual([]);
  });

  it("不是本部署的币 → deployment_coin_mismatch，只减仓与撤单也拦；币名不分大小写", () => {
    expect(deploymentOverrideDenials(OVERRIDE, { ...OPEN, coin: "ETH" })).toEqual([
      "deployment_coin_mismatch",
    ]);
    expect(deploymentOverrideDenials(OVERRIDE, { ...CLOSE, coin: "ETH" })).toEqual([
      "deployment_coin_mismatch",
    ]);
    expect(
      deploymentOverrideDenials({ ...OVERRIDE, coin: "kPEPE" }, { ...OPEN, coin: "KPEPE" }),
    ).toEqual([]);
  });

  it("开仓名义超部署单笔上限 → deployment_order_notional；名义不是合法十进制也拒", () => {
    expect(deploymentOverrideDenials(OVERRIDE, { ...OPEN, notionalUsd: "300.01" })).toEqual([
      "deployment_order_notional",
    ]);
    expect(deploymentOverrideDenials(OVERRIDE, { ...OPEN, notionalUsd: "300" })).toEqual([]);
    expect(deploymentOverrideDenials(OVERRIDE, { ...OPEN, notionalUsd: "abc" })).toEqual([
      "deployment_order_notional",
    ]);
  });

  it("杠杆超运行配置、或读不到 → deployment_leverage", () => {
    expect(deploymentOverrideDenials(OVERRIDE, { ...OPEN, leverage: 4 })).toEqual([
      "deployment_leverage",
    ]);
    expect(deploymentOverrideDenials(OVERRIDE, { ...OPEN, leverage: null })).toEqual([
      "deployment_leverage",
    ]);
  });

  it("不是逐仓、或读不到保证金模式 → deployment_margin_mode（实盘一律逐仓，spec §11.2）", () => {
    expect(deploymentOverrideDenials(OVERRIDE, { ...OPEN, isolated: false })).toEqual([
      "deployment_margin_mode",
    ]);
    expect(deploymentOverrideDenials(OVERRIDE, { ...OPEN, isolated: null })).toEqual([
      "deployment_margin_mode",
    ]);
  });

  it("调杠杆：不产生名义，目标杠杆超运行配置 → deployment_leverage", () => {
    const setLeverage: DeploymentWriteFacts = {
      coin: "BTC",
      riskReducing: false,
      notionalUsd: null,
      leverage: 5,
      isolated: true,
    };
    expect(deploymentOverrideDenials(OVERRIDE, setLeverage)).toEqual(["deployment_leverage"]);
    expect(deploymentOverrideDenials(OVERRIDE, { ...setLeverage, leverage: 3 })).toEqual([]);
  });
});
