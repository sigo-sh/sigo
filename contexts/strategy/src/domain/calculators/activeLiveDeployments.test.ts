import { describe, expect, it } from "vitest";

import type { Deployment, DeploymentAccount } from "../entities/deployment";
import type { OpenPositionSnapshot } from "../ledger/records";
import {
  activeLiveDeployments,
  liveDeploymentOn,
  type LiveDeploymentListInput,
} from "./activeLiveDeployments";

const position = (direction: "long" | "short"): OpenPositionSnapshot => ({
  entryId: "L",
  direction,
  size: "0.01",
  entryTime: 0,
  entryPrice: "80000",
  unrealizedPnl: "0",
});

function item(
  id: string,
  overrides: {
    readonly mode?: Deployment["mode"];
    readonly status?: Deployment["status"];
    readonly coin?: string;
    readonly position?: OpenPositionSnapshot | null;
  } = {},
): LiveDeploymentListInput {
  const account: DeploymentAccount = {
    cash: "1000",
    equity: "1000",
    fees: { hl: "0", builder: "0" },
    funding: "0",
    position: overrides.position ?? null,
  };
  return {
    deployment: {
      id,
      mode: overrides.mode ?? "live",
      status: overrides.status ?? "running",
      scriptId: `script-${id}`,
      config: { coin: overrides.coin ?? "BTC" },
    },
    account,
    scriptName: `Strategy ${id}`,
    versionNumber: 3,
  };
}

describe("activeLiveDeployments：交易页上的实盘部署（SIGLA-2055，spec §11.5 / §11.9）", () => {
  it("只要实盘、运行中 + 暂停中的，保持列表顺序；方向取自持仓，空仓为 null", () => {
    const rows = activeLiveDeployments([
      item("a", { position: position("short") }),
      item("b", { mode: "paper" }),
      item("c", { status: "paused", coin: "ETH" }),
      item("d", { status: "stopped" }),
    ]);

    expect(rows).toEqual([
      {
        deploymentId: "a",
        scriptId: "script-a",
        coin: "BTC",
        direction: "short",
        scriptName: "Strategy a",
        versionNumber: 3,
      },
      {
        deploymentId: "c",
        scriptId: "script-c",
        coin: "ETH",
        direction: null,
        scriptName: "Strategy c",
        versionNumber: 3,
      },
    ]);
  });

  it("按币找在跑的那个（主账户同币只能有一个实盘部署）；没有为 null", () => {
    const rows = activeLiveDeployments([item("a"), item("c", { coin: "ETH" })]);

    expect(liveDeploymentOn(rows, "ETH")?.deploymentId).toBe("c");
    expect(liveDeploymentOn(rows, "SOL")).toBeNull();
  });
});
