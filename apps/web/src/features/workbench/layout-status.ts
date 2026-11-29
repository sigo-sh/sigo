import type { ComputerStatus } from "./computers.ts";

// 布局读取何时该挂推送和轮询（SIGO-195 review A4/A5）：电脑离线、等待批准、被拒，或 `hc machine`
// 目标不在线时不重复请求；恢复后由 status/machine.state 变化重新启用。断开的机器已经有自己的
// 「连接中断」提示，不再叠一条「读不到布局」。

function machineReadable(machine: { state: string } | undefined): boolean {
  return !machine || machine.state === "connected";
}

export function layoutReadable(
  status: ComputerStatus,
  machine: { state: string } | undefined,
): boolean {
  return status === "online" && machineReadable(machine);
}

export function showsLayoutError({
  isError,
  coreLost,
  machine,
}: {
  isError: boolean;
  coreLost: boolean;
  machine: { state: string } | undefined;
}): boolean {
  return isError && !coreLost && machineReadable(machine);
}
