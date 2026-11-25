import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const companion = fileURLToPath(new URL("../../apps/companion/dist/main.js", import.meta.url));

export function runCompanion(env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [companion], {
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
  const child = spawn(process.execPath, [companion, "login"], {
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

/** 启动守护进程并等它自行退出（例如已有 Companion 在运行时），返回退出码与合并后的 stdout、stderr。 */
export function runCompanionToExit(env: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, [companion], {
    env,
    encoding: "utf8",
    timeout: 15_000,
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

/** 运行 `sigo status`，返回退出码与合并后的 stdout、stderr。 */
export function runStatus(env: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, [companion, "status"], {
    env,
    encoding: "utf8",
    timeout: 15_000,
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

/** 运行 `sigo devices …`，返回退出码与合并后的 stdout、stderr。 */
export function runDevices(env: NodeJS.ProcessEnv, ...args: string[]) {
  const result = spawnSync(process.execPath, [companion, "devices", ...args], {
    env,
    encoding: "utf8",
    timeout: 15_000,
  });
  return { code: result.status, output: result.stdout + result.stderr };
}
