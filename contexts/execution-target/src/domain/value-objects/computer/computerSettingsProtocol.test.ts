import { describe, expect, it } from "vitest";

import { computerSettingsViewOf } from "./computerSettingsProtocol";

describe("云电脑设置视图（SIGLA-2206）", () => {
  it("Badge 三态：starting 并入 running、standby → idle、没有存储 → none", () => {
    expect(computerSettingsViewOf("starting", null).status).toBe("running");
    expect(computerSettingsViewOf("running", null).status).toBe("running");
    expect(computerSettingsViewOf("standby", null).status).toBe("idle");
    expect(computerSettingsViewOf("none", null).status).toBe("none");
  });

  it("最近一次重置取自所有者级审计：`at` + `detail.by`，没重置过为 null", () => {
    expect(
      computerSettingsViewOf("none", {
        at: "2026-11-02T14:02:00.000Z",
        detail: { by: "web" },
      }),
    ).toEqual({
      status: "none",
      lastResetAt: "2026-11-02T14:02:00.000Z",
      lastResetBy: "web",
      bannedAt: null,
    });
    expect(computerSettingsViewOf("standby", null)).toEqual({
      status: "idle",
      lastResetAt: null,
      lastResetBy: null,
      bannedAt: null,
    });
  });

  it("运营封禁：bannedAt 带出（SIGLA-2207），状态仍是机器三态", () => {
    expect(computerSettingsViewOf("standby", null, "2026-11-08T09:40:00.000Z")).toEqual({
      status: "idle",
      lastResetAt: null,
      lastResetBy: null,
      bannedAt: "2026-11-08T09:40:00.000Z",
    });
  });
});
