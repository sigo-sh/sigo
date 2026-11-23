import type { ComputerSettingsView } from "@sigla/execution-target";

/** 云电脑状态的短标签键（「Computer」区徽标与「执行端」区摘要行共用同一判定，SIGLA-2206 / 2245）。 */
export type ComputerStatusKey = "banned" | "none" | "idle" | "running";

export function computerStatusKey(view: ComputerSettingsView): ComputerStatusKey {
  if (view.bannedAt !== null) return "banned";
  return view.status;
}
