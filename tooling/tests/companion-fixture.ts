import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve entrypoint via `@sigo/companion`'s declared `bin.sigo` so tests invoke the packaged `sigo` command.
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
 * Mark first-run onboarding as completed in Companion's state directory (completion flag belongs to the environment,
 * shared by Desktop and local browser): workbench-only tests open the local page straight into the workbench.
 * Onboarding itself is verified from an empty directory by local-workbench.spec and desktop-core-lost.spec.
 */
export function skipLocalOnboarding(stateDirectory: string) {
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(join(stateDirectory, "onboarding.json"), JSON.stringify({ completedAt: 0 }));
}

/** Run `sigo ...` synchronously and return exit code plus combined stdout and stderr. */
export function runSigo(env: NodeJS.ProcessEnv, ...args: string[]) {
  const result = spawnSync(process.execPath, [sigo, ...args], {
    env,
    encoding: "utf8",
    timeout: 15_000,
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

/** Run `sigo start` and wait for it to print its local listening origin. */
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
    /** Daemon stdout accumulated so far (local notices like "new device connected"). */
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
 * Run `sigo login`: resolve `verification` once the confirmation URL is printed, and resolve `exit` with exit code and full output.
 * Combines stdout and stderr so CLI prompts can be asserted regardless of stream.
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

/** Run `sigo start` and wait for it to exit on its own (e.g. when Companion is already running). */
export function runCompanionToExit(env: NodeJS.ProcessEnv) {
  return runSigo(env, "start");
}

/** Run `sigo status`. */
export function runStatus(env: NodeJS.ProcessEnv) {
  return runSigo(env, "status");
}

/** Run `sigo devices ...`. */
export function runDevices(env: NodeJS.ProcessEnv, ...args: string[]) {
  return runSigo(env, "devices", ...args);
}
