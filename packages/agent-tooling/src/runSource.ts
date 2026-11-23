import { z } from "zod";

// Run 来源词表（ADR-0327 §1 `RunSource`）：事实表 `sources` 与可见集计算按它收窄，核心的 Run 记录也用它。

/**
 * Run 来源：用户发言 / Routine 触发 / 后台命令结束唤起（`desktop_command`，ADR-0277 §6：桌面节点的后台命令进入终态，
 * DO 唤起启动它的 bot 读输出尾部回报）。
 */
export const RUN_SOURCES = ["user", "routine", "desktop_command"] as const;

export const RunSourceSchema = z.enum(RUN_SOURCES);
export type RunSource = z.infer<typeof RunSourceSchema>;
