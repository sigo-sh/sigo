import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const companion = fileURLToPath(
  new URL("../../apps/companion/dist/main.js", import.meta.url),
);

export function runCompanion(env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [companion], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const origin = new Promise<string>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) =>
      reject(new Error(`Companion exited: ${code}`)),
    );
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
      const match = /Listening at (http:\/\/127\.0\.0\.1:\d+)\n/.exec(output);
      if (match?.[1]) resolve(match[1]);
    });
  });
  return {
    origin,
    invite: () =>
      execFileSync(process.execPath, [companion, "invite"], {
        env,
        encoding: "utf8",
      }).trim(),
    relayLink: () =>
      execFileSync(process.execPath, [companion, "relay-link"], {
        env,
        encoding: "utf8",
      }).trim(),
    async stop() {
      if (
        child.exitCode !== null ||
        child.signalCode !== null ||
        child.pid === undefined
      )
        return;
      const stopped = once(child, "exit");
      child.kill();
      await stopped;
    },
  };
}
