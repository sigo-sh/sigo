import { describe, expect, it } from "vitest";

import type { LiveDeploymentGrant } from "../../entities/liveDeploymentGrant";
import { liveDeploymentVerdict } from "./liveDeploymentGate";

const NOW = Date.parse("2026-11-20T00:00:00Z");

const grant = (over: Partial<LiveDeploymentGrant> = {}): LiveDeploymentGrant => ({
  grantId: "g1",
  deploymentId: null,
  network: "testnet",
  coin: "BTC",
  scriptVersion: null,
  status: "granted",
  grantedAt: "2026-11-20T00:00:00Z",
  expiresAt: NOW + 60_000,
  boundAt: null,
  retiredAt: null,
  retireReason: null,
  ...over,
});

const live = (over: Partial<LiveDeploymentGrant> = {}) =>
  grant({
    deploymentId: "d1",
    status: "live",
    boundAt: "2026-11-20T00:00:01Z",
    ...over,
  });

const verdict = (
  input: Partial<Parameters<typeof liveDeploymentVerdict>[0]>,
): ReturnType<typeof liveDeploymentVerdict> =>
  liveDeploymentVerdict({
    byDeployment: null,
    byGrant: null,
    coin: "BTC",
    network: "testnet",
    nowMs: NOW,
    ...input,
  });

describe("名册闸", () => {
  it("名册外的部署、没带授权 → 拒", () => {
    expect(verdict({})).toEqual({ kind: "deny", reason: "deployment_not_granted" });
  });

  it("已绑定且 live、币与网络对得上 → 放行（币不分大小写）", () => {
    expect(verdict({ byDeployment: live(), coin: "btc" })).toEqual({ kind: "allow" });
  });

  it("币或网络对不上 → 拒", () => {
    expect(verdict({ byDeployment: live(), coin: "ETH" }).kind).toBe("deny");
    expect(verdict({ byDeployment: live(), network: "mainnet" }).kind).toBe("deny");
  });

  it("退役后 → 拒", () => {
    const retired = live({ status: "retired", retiredAt: "x", retireReason: "stopped" });
    expect(verdict({ byDeployment: retired }).kind).toBe("deny");
  });

  it("首笔带着有效授权 → 绑定", () => {
    expect(verdict({ byGrant: grant() })).toEqual({ kind: "bind", grantId: "g1" });
  });

  it("授权超过 10 分钟（到期）/ 已用过 / 币不符 → 拒", () => {
    expect(verdict({ byGrant: grant({ expiresAt: NOW }) }).kind).toBe("deny");
    expect(verdict({ byGrant: live() }).kind).toBe("deny");
    expect(verdict({ byGrant: grant(), coin: "ETH" }).kind).toBe("deny");
  });
});
