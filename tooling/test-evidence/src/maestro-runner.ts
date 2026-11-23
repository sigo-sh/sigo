import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { readBootedIosSimulators, readOnlyBootedIosSimulator } from "./ios-simulator";

interface MaestroRunPaths {
  junit: string;
  maestroArtifacts: string;
  flow: string;
}

export function runMaestroOnBootedIosSimulator(paths: MaestroRunPaths, repoRoot: string): number {
  const maestroBinary = join(homedir(), ".maestro", "bin", "maestro");
  if (!existsSync(maestroBinary)) {
    throw new Error("缺少 Maestro CLI；请按 verify-mobile skill 安装 mobile-dev-inc 版本");
  }
  const devices = JSON.parse(
    execFileSync("xcrun", ["simctl", "list", "devices", "booted", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
    }),
  ) as unknown;
  const installedUdids = readBootedIosSimulators(devices)
    .filter(
      (simulator) =>
        spawnSync(
          "xcrun",
          ["simctl", "get_app_container", simulator.udid, "pro.sigla.mobile.testnet", "app"],
          { cwd: repoRoot, stdio: "ignore" },
        ).status === 0,
    )
    .map((simulator) => simulator.udid);
  const simulator = readOnlyBootedIosSimulator(devices, installedUdids);
  process.stdout.write(`iOS simulator: ${simulator.name} (${simulator.udid})\n`);
  const result = spawnSync(
    maestroBinary,
    [
      "test",
      "--platform",
      "ios",
      "--udid",
      simulator.udid,
      "--format",
      "JUNIT",
      "--output",
      paths.junit,
      "--debug-output",
      paths.maestroArtifacts,
      "--flatten-debug-output",
      paths.flow,
    ],
    {
      cwd: repoRoot,
      env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: "1" },
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  if (result.status === null) {
    throw new Error(`Maestro 被 signal 终止：${result.signal ?? "unknown"}`);
  }
  if (!existsSync(paths.junit)) throw new Error("Maestro 未生成 JUnit XML");
  return result.status;
}
