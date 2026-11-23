import { isRecord } from "./snapshot-schema";

export interface IosSimulator {
  name: string;
  udid: string;
}

export function readBootedIosSimulators(input: unknown): IosSimulator[] {
  if (!isRecord(input) || !isRecord(input["devices"])) {
    throw new Error("simctl devices JSON 无效");
  }
  const deviceGroups: unknown[][] = Object.entries(input["devices"])
    .filter(([runtime]) => runtime.includes("SimRuntime.iOS-"))
    .map(([, devices]) => (Array.isArray(devices) ? (devices as unknown[]) : []));
  return deviceGroups
    .flat()
    .filter(
      (device): device is { name: string; udid: string; state: string } =>
        isRecord(device) &&
        typeof device["name"] === "string" &&
        typeof device["udid"] === "string" &&
        device["state"] === "Booted",
    )
    .map(({ name, udid }) => ({ name, udid }));
}

export function readOnlyBootedIosSimulator(
  input: unknown,
  installedUdids: readonly string[],
): IosSimulator {
  const simulators = readBootedIosSimulators(input);
  if (simulators.length === 0) throw new Error("没有 booted iOS simulator");
  const installedUdidSet = new Set(installedUdids);
  const candidates = simulators.filter((simulator) => installedUdidSet.has(simulator.udid));
  if (candidates.length === 0) throw new Error("没有安装 Sigla 的 booted iOS simulator");
  if (candidates.length > 1) {
    throw new Error("存在多个已安装 Sigla 的 booted iOS simulator；请只保留一个设备启动");
  }
  return candidates[0]!;
}
