import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

import { devHome, type DevHome } from "./dev-core.ts";
import { listInstances, registerInstance, type DevInstance } from "./instances.ts";

let root: string;
let home: DevHome;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sigo-dev-instances-"));
  home = devHome({ SIGO_DEV_HOME: root });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function instance(pid: number, name: string, startedAt: number): DevInstance {
  return {
    pid,
    name,
    branch: `feat/${name}`,
    worktree: `/repo/.worktrees/${name}`,
    page: "http://127.0.0.1:5173/",
    companionPort: 50_000,
    core: { kind: "shared", socket: home.socket },
    startedAt,
  };
}

test("登记的实例按启动时间列出；撤销登记后不再列出", () => {
  const later = registerInstance(home, instance(process.pid, "b", 2));
  // 用父进程的 pid 当第二个活着的实例。
  registerInstance(home, instance(process.ppid, "a", 1));
  expect(listInstances(home).map(({ name }) => name)).toEqual(["a", "b"]);
  later();
  expect(listInstances(home).map(({ name }) => name)).toEqual(["a"]);
});

test("进程已不在或内容坏掉的登记在列出时清掉", () => {
  registerInstance(home, instance(2 ** 22 + 12_345, "gone", 1));
  mkdirSync(home.instances, { recursive: true });
  const broken = join(home.instances, "999.json");
  writeFileSync(broken, "{");
  expect(listInstances(home)).toEqual([]);
  expect(existsSync(broken)).toBe(false);
});

test("还没有任何登记时列表为空", () => {
  expect(listInstances(home)).toEqual([]);
});
