import { CoreProtocolError, type CoreSessions } from "@sigo/environment/server";
import { describe, expect, test } from "vitest";

import type { TerminalControlEvent } from "../contract.ts";
import { TerminalUnavailable } from "../infrastructure/core-directory.ts";
import { TerminalControl } from "./terminal-control.ts";

// Unreachable core, protocol mismatch, or missing terminal count as "unavailable"; all other exceptions are bugs in this layer and must bubble rather than being swallowed as "unavailable".

const REFERENCE = { environmentId: "env-1", coreId: "core-1", address: "t1" };
const GRID = { cols: 80, rows: 24 };
const ME = { kind: "computer" } as const;

function failingCore(error: unknown): CoreSessions {
  const fail = () => Promise.reject(error);
  return { find: fail } as unknown as CoreSessions;
}

function watched(control: TerminalControl) {
  let event: TerminalControlEvent | undefined;
  control.watch(REFERENCE, "s1", (next) => (event = next));
  if (!event) throw new Error("watch 没有给出当前状态");
  return { streamId: event.streamId, generation: event.generation };
}

describe("TerminalControl 只把 core 故障当成不可用", () => {
  const coreFailures: [string, unknown][] = [
    ["终端不在", new TerminalUnavailable()],
    ["core 协议错误", new CoreProtocolError("Incomplete core frame.")],
    ["连接被拒", Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })],
    ["超时中止", new DOMException("timeout", "TimeoutError")],
  ];
  test.each(coreFailures)("take 遇到%s回 unavailable", async (_name, error) => {
    const control = new TerminalControl(failingCore(error), "env-1");
    await expect(control.take("s1", watched(control), GRID, ME)).resolves.toBe("unavailable");
  });

  test("take 遇到程序缺陷时抛出，且不留下正在建立的租约", async () => {
    const control = new TerminalControl(failingCore(new TypeError("boom")), "env-1");
    const version = watched(control);
    await expect(control.take("s1", version, GRID, ME)).rejects.toThrow(TypeError);
    const fresh = watched(control);
    await expect(control.take("s1", fresh, GRID, ME)).rejects.toThrow(TypeError);
  });

  test("presize 遇到程序缺陷时抛出", async () => {
    const control = new TerminalControl(failingCore(new TypeError("boom")), "env-1");
    let event: TerminalControlEvent | undefined;
    control.watch(REFERENCE, "s1", (next) => (event = next), ME, false);
    const version = { streamId: event!.streamId, generation: event!.generation };
    await expect(control.presize("s1", version, GRID, ME)).rejects.toThrow(TypeError);
  });

  test("快速回复遇到程序缺陷时抛出，core 故障才回 unavailable", async () => {
    const signal = AbortSignal.timeout(1000);
    const broken = new TerminalControl(failingCore(new TypeError("boom")), "env-1");
    await expect(
      broken.reply(REFERENCE, ME, { kind: "key", key: "enter" }, signal),
    ).rejects.toThrow(TypeError);
    const down = new TerminalControl(failingCore(new CoreProtocolError("x")), "env-1");
    await expect(down.reply(REFERENCE, ME, { kind: "key", key: "enter" }, signal)).resolves.toBe(
      "unavailable",
    );
  });
});
