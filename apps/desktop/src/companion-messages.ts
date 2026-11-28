import { companionHolderSchema } from "@sigo/environment/contract";
import { z } from "zod";

// 主进程与托管 Companion（utility process）之间的宿主消息（ADR-0014）。两端互为外部输入，都按 schema 收窄。
// 只剩生命周期（ready / stop / already-running）与中继、core 切换。接管、查看、焦点、在场、设备管理与
// 「添加手机」都由窗口作为 Companion 的普通客户端（本机主人）经 API 完成。

/** 主进程 → Companion。 */
// switch-core：换了 core 选择，Companion 中止连向旧 core 的流，下次连接重新取来源。
export const hostMessageSchema = z.enum(["refresh-relay", "switch-core", "stop"]);
export type HostMessage = z.infer<typeof hostMessageSchema>;

/** Companion → 主进程。 */
export const companionMessageSchema = z.union([
  z.literal("ready"),
  z.object({ kind: z.literal("already-running"), holder: companionHolderSchema }),
]);
