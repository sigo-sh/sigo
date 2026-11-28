import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// 按 `@sigo/companion` 声明的 `bin.sigo` 找入口，测试跑的就是装好后的 `sigo` 命令。
const companionPackage = new URL("../../apps/companion/package.json", import.meta.url);
const declared: unknown = JSON.parse(readFileSync(companionPackage, "utf8"));
const bin =
  typeof declared === "object" && declared !== null && "bin" in declared ? declared.bin : undefined;
const entry =
  typeof bin === "object" && bin !== null && "sigo" in bin && typeof bin.sigo === "string"
    ? bin.sigo
    : undefined;
if (!entry) throw new Error("@sigo/companion must declare bin.sigo.");
const sigo = fileURLToPath(new URL(entry, companionPackage));

/**
 * 在 Companion 状态目录里记下首次启动引导已走完（完成标记属于环境，桌面与本机浏览器共用）：只验工作台的用例
 * 打开本机页面直接进工作台。引导本身由 local-workbench.spec 与 desktop-core-lost.spec 从空目录验。
 */
export function skipLocalOnboarding(stateDirectory: string) {
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(join(stateDirectory, "onboarding.json"), JSON.stringify({ completedAt: 0 }));
}

/** 同步运行一次 `sigo …`，返回退出码与合并后的 stdout、stderr。 */
export function runSigo(env: NodeJS.ProcessEnv, ...args: string[]) {
  const result = spawnSync(process.execPath, [sigo, ...args], {
    env,
    encoding: "utf8",
    timeout: 15_000,
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

/** 运行 `sigo start`，等它打印本机监听地址。 */
export function runCompanion(env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [sigo, "start"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let printed = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    printed += chunk;
  });
  const origin = new Promise<string>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Companion exited: ${code}`)));
    let output = "";
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      const match = /Listening at (http:\/\/127\.0\.0\.1:\d+)\n/.exec(output);
      if (match?.[1]) resolve(match[1]);
    });
  });
  return {
    origin,
    pid: child.pid,
    /** 守护进程至今的 stdout（本机提示，如「新设备已连接」）。 */
    output: () => printed,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
      const stopped = once(child, "exit");
      child.kill();
      await stopped;
    },
  };
}

/**
 * 运行 `sigo login`：从输出里读到确认地址后交给测试，进程结束时给出退出码和全部输出。
 * stdout、stderr 合在一起读，CLI 的提示走哪一路都能断言。
 */
export function runLogin(env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [sigo, "login"], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const verification = new Promise<URL>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", () => reject(new Error(`login exited early:\n${output}`)));
    const read = (chunk: string) => {
      output += chunk;
      const match = /^(https?:\/\/\S+user_code=\S+)$/m.exec(output);
      if (match?.[1]) resolve(new URL(match[1]));
    };
    child.stdout.setEncoding("utf8").on("data", read);
    child.stderr.setEncoding("utf8").on("data", read);
  });
  const exit = once(child, "exit").then(([code]) => ({ code: code as number | null, output }));
  return {
    verification,
    exit,
    output: () => output,
    stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    },
  };
}

/** 运行 `sigo start` 并等它自行退出（例如已有 Companion 在运行时）。 */
export function runCompanionToExit(env: NodeJS.ProcessEnv) {
  return runSigo(env, "start");
}

/** 运行 `sigo status`。 */
export function runStatus(env: NodeJS.ProcessEnv) {
  return runSigo(env, "status");
}

/** 运行 `sigo devices …`。 */
export function runDevices(env: NodeJS.ProcessEnv, ...args: string[]) {
  return runSigo(env, "devices", ...args);
}
