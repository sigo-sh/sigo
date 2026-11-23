import { describe, expect, it } from "vitest";

import type { DeploymentMode, DeploymentStatus } from "../entities/deployment";
import { runTally } from "./runTally";

const run = (mode: DeploymentMode, status: DeploymentStatus, versionId = "v1") => ({
  deployment: { mode, status, versionId },
});

describe("runTally", () => {
  it("运行中与暂停中分开数，活跃 = 两者之和", () => {
    expect(
      runTally([run("paper", "running"), run("live", "paused"), run("paper", "paused")]),
    ).toEqual({
      running: 1,
      paused: 2,
      active: 3,
      live: true,
      paper: true,
    });
  });

  it("只有模拟：paper 为真、live 为假", () => {
    expect(runTally([run("paper", "running")])).toEqual({
      running: 1,
      paused: 0,
      active: 1,
      live: false,
      paper: true,
    });
  });

  it("只有实盘（暂停中也算有）", () => {
    expect(runTally([run("live", "paused")])).toEqual({
      running: 0,
      paused: 1,
      active: 1,
      live: true,
      paper: false,
    });
  });

  it("都没有：空列表与只有已停止的一样", () => {
    const none = { running: 0, paused: 0, active: 0, live: false, paper: false };
    expect(runTally([])).toEqual(none);
    expect(runTally([run("live", "stopped"), run("paper", "stopped")])).toEqual(none);
  });

  it("已停止的不计入，也不让模式变真", () => {
    expect(runTally([run("paper", "stopped"), run("live", "running")])).toEqual({
      running: 1,
      paused: 0,
      active: 1,
      live: true,
      paper: false,
    });
  });

  it("按模式、按版本只数其中一部分", () => {
    const runs = [
      run("live", "running", "v1"),
      run("paper", "paused", "v1"),
      run("paper", "running", "v2"),
      run("paper", "stopped", "v2"),
    ];
    expect(runTally(runs, { mode: "paper" })).toMatchObject({ running: 1, paused: 1, active: 2 });
    expect(runTally(runs, { mode: "live" })).toMatchObject({ active: 1, live: true, paper: false });
    expect(runTally(runs, { versionId: "v2" })).toMatchObject({ running: 1, paused: 0, active: 1 });
    expect(runTally(runs, { mode: "live", versionId: "v2" }).active).toBe(0);
  });
});
