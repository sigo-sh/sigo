import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

import { DevUsageError, parseDevArguments } from "./arguments.ts";
import {
  coreListening,
  DEV_CORE_SESSION,
  devHome,
  readServerStatus,
  scrubCoreEnvironment,
  sharedCoreEnvironment,
} from "./dev-core.ts";

// 开发入口默认绝不连日常 core（SIGO-161）：从 herdr 终端或日常 shell 里跑 `pnpm dev`，
// 继承来的 HC_SOCKET / HC_TERMINAL_SOCKET 都指向日常 core；默认选择与发给 hc 的环境都只认开发目录。

const DAILY_SOCKET = "/Users/someone/.local/state/herdr-core/default/default.sock";
const inheritedFromDailyTerminal = {
  HOME: "/Users/someone",
  PATH: "/usr/bin",
  HC_SOCKET: DAILY_SOCKET,
  HC_SESSION: "default",
  HC_TERMINAL_SOCKET: DAILY_SOCKET,
  HC_TERMINAL_ID: "t1k4",
  HC_SCOPE: "scope",
  SIGO_CORE_SOCKETS: JSON.stringify([DAILY_SOCKET]),
  SIGO_STATE_DIR: "/Users/someone/.sigo",
};

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sigo-dev-core-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("不带参数默认连共享开发 core，socket 在开发目录下，不是继承来的日常 core", () => {
  expect(parseDevArguments([])).toEqual({
    core: { kind: "shared" },
    open: true,
    desktop: false,
  });
  const home = devHome(inheritedFromDailyTerminal);
  expect(home.socket).toBe(`/Users/someone/.sigo-dev/herdr-core/${DEV_CORE_SESSION}.sock`);
  expect(home.socket).not.toBe(DAILY_SOCKET);
});

test("对共享开发 core 执行 hc 时，继承来的日常 core 变量全部换掉", () => {
  const home = devHome({ ...inheritedFromDailyTerminal, SIGO_DEV_HOME: root });
  const env = sharedCoreEnvironment(home, inheritedFromDailyTerminal);
  expect(env["HC_SOCKET"]).toBe(join(root, "herdr-core", `${DEV_CORE_SESSION}.sock`));
  expect(env["HC_SESSION"]).toBe(DEV_CORE_SESSION);
  expect(env["XDG_STATE_HOME"]).toBe(root);
  expect(env["XDG_RUNTIME_DIR"]).toBe(root);
  for (const name of ["HC_TERMINAL_SOCKET", "HC_TERMINAL_ID", "HC_SCOPE", "SIGO_CORE_SOCKETS"])
    expect(env[name]).toBeUndefined();
  expect(Object.values(env)).not.toContain(DAILY_SOCKET);
  // 开发 core 里的 shell 沿用用户自己的 HOME。
  expect(env["HOME"]).toBe("/Users/someone");
});

test("给隔离 core 脚本的环境同样不带任何日常 core 变量", () => {
  const env = scrubCoreEnvironment(inheritedFromDailyTerminal);
  expect(Object.values(env)).not.toContain(DAILY_SOCKET);
  expect(env["SIGO_STATE_DIR"]).toBeUndefined();
});

test("SIGO_DEV_HOME 必须是绝对路径", () => {
  expect(() => devHome({ SIGO_DEV_HOME: "relative/dir" })).toThrow("SIGO_DEV_HOME 必须是绝对路径");
});

test("--isolated 与 --core 二选一；--core 要绝对路径", () => {
  expect(parseDevArguments(["--isolated", "--no-open"])).toEqual({
    core: { kind: "isolated" },
    open: false,
    desktop: false,
  });
  expect(parseDevArguments(["--", "--core", "/tmp/a.sock"])).toEqual({
    core: { kind: "explicit", socket: "/tmp/a.sock" },
    open: true,
    desktop: false,
  });
  expect(parseDevArguments(["--core=/tmp/b.sock"]).core).toEqual({
    kind: "explicit",
    socket: "/tmp/b.sock",
  });
  expect(() => parseDevArguments(["--isolated", "--core", "/tmp/a.sock"])).toThrow(DevUsageError);
  expect(() => parseDevArguments(["--core"])).toThrow(DevUsageError);
  expect(() => parseDevArguments(["--core", "a.sock"])).toThrow(DevUsageError);
  expect(() => parseDevArguments(["--daily"])).toThrow(DevUsageError);
});

test("pnpm dev:desktop 的参数：起桌面窗口、不开浏览器，可与 core 选择并用", () => {
  expect(parseDevArguments(["--desktop", "--no-open", "--isolated"])).toEqual({
    core: { kind: "isolated" },
    open: false,
    desktop: true,
  });
});

test("core 是否在跑只连 socket 判断：没有文件、没人听、有人听", async () => {
  const socket = join(root, "core.sock");
  expect(await coreListening(socket)).toBe(false);
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  expect(await coreListening(socket)).toBe(true);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  expect(await coreListening(socket)).toBe(false);
});

test("hc server status --json 的输出按外部输入校验：只取 pid 与版本，不合格时为 undefined", () => {
  expect(readServerStatus('{"pid":4242,"version":"0.9.1","uptime":12}')).toEqual({
    pid: 4242,
    version: "0.9.1",
  });
  for (const stdout of ['{"pid":"4242","version":"0.9.1"}', '{"pid":4242}', "null", "not json"])
    expect(readServerStatus(stdout), stdout).toBeUndefined();
});
