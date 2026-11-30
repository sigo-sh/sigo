import { describe, expect, test } from "vitest";

import { firstCoreId, parseApiArguments, selectInstance } from "./inspect-cli.ts";
import type { DevInstance } from "./instances.ts";

function instance(pid: number, worktree: string, startedAt: number): DevInstance {
  return {
    pid,
    name: "herdbeat",
    branch: "main",
    worktree,
    page: "http://127.0.0.1:5173/",
    companionPort: 50_000,
    core: { kind: "daily", socket: "/tmp/core.sock" },
    startedAt,
  };
}

describe("selectInstance", () => {
  test("只选当前 worktree 的实例，多个时取最近启动的", () => {
    const instances = [
      instance(1, "/repo/main", 1),
      instance(2, "/repo/main", 2),
      instance(3, "/repo/other", 3),
    ];
    expect(selectInstance(instances, "/repo/main")?.pid).toBe(2);
    expect(selectInstance(instances, "/repo/missing")).toBeUndefined();
  });
});

describe("parseApiArguments", () => {
  test("解析路径、core 和 JSON body", () => {
    expect(parseApiArguments(["/api/layout", "--core", "core-1", "--body", '{"foo":1}'])).toEqual({
      path: "/api/layout",
      core: "core-1",
      body: { foo: 1 },
    });
    expect(parseApiArguments(["/api/terminals"])).toEqual({ path: "/api/terminals" });
  });

  test("拒绝非 /api 路径、坏 core、坏 JSON 和未知参数", () => {
    for (const argv of [
      ["/status"],
      ["/api/layout", "--core", "../bad"],
      ["/api/layout", "--body", "[]"],
      ["/api/layout", "--body", "{"],
      ["/api/layout", "--wat"],
    ]) {
      expect(parseApiArguments(argv)).toHaveProperty("error");
    }
  });
});

describe("firstCoreId", () => {
  test("从终端目录取第一个 core；坏形状返回 undefined", () => {
    expect(firstCoreId({ cores: [{ coreId: "core-1" }, { coreId: "core-2" }] })).toBe("core-1");
    expect(firstCoreId({ cores: [] })).toBeUndefined();
    expect(firstCoreId({ cores: [{ name: "x" }] })).toBeUndefined();
    expect(firstCoreId(null)).toBeUndefined();
  });
});
