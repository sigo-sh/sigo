import { spawn } from "node:child_process";
import { once } from "node:events";

import { expect, test } from "vitest";

import { watchHolderExit } from "../src/holder-exit.ts";

// Desktop acts only as a client while a CLI Companion is serving: watch the holder process and
// take over management as soon as it exits, without repeatedly spawning probe processes to race for the lock.

function holder() {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1_000)"], {
    stdio: "ignore",
  });
  if (!child.pid) throw new Error("child did not start");
  return { child, pid: child.pid };
}

test("持有者进程退出后很快回调一次", async () => {
  const { child, pid } = holder();
  let exits = 0;
  const exited = new Promise<void>((resolve) => {
    watchHolderExit(
      pid,
      () => {
        exits++;
        resolve();
      },
      50,
    );
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(exits).toBe(0);
  const started = Date.now();
  child.kill("SIGKILL");
  await once(child, "exit");
  await exited;
  expect(Date.now() - started).toBeLessThan(1_000);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(exits).toBe(1);
});

test("取消后持有者退出也不回调", async () => {
  const { child, pid } = holder();
  let exits = 0;
  const cancel = watchHolderExit(pid, () => exits++, 50);
  cancel();
  child.kill("SIGKILL");
  await once(child, "exit");
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(exits).toBe(0);
});
