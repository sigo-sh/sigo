import { companionHolderSchema } from "@sigo/environment/contract";
import { z } from "zod";

// 主进程与托管 Companion（utility process）之间的宿主消息（ADR-0014）。两端互为外部输入，都按 schema 收窄。
// 只剩生命周期（ready / stop / already-running）。core 选择（SIGO-165）、挂账号（挂上后 Companion 自己重连中继）、接管、查看、
// 焦点、在场、设备管理与「添加手机」都由窗口或主进程作为 Companion 的普通客户端（本机主人）经 API 完成。

/** 主进程 → Companion。 */
export const hostMessageSchema = z.enum(["stop"]);
export type HostMessage = z.infer<typeof hostMessageSchema>;

/** Companion → 主进程。 */
export const companionMessageSchema = z.union([
  z.literal("ready"),
  z.object({ kind: z.literal("already-running"), holder: companionHolderSchema }),
]);
