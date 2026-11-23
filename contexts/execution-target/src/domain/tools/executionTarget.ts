import { z } from "zod";

// 执行端标注（ADR-0261 §8，规格 `docs/bot/desktop-node.md` §3.1）：`execution` 层两个包的卡片外壳都带它，三端在卡头显示
// 「在 <名字> 上」。云电脑卡恒为 `{ kind: "computer" }`；桌面节点卡带 `{ kind: "desktop", nodeId, name }`（SIGLA-2244 只留位，
// 还没有工具用它）。卡片解码侧对未知 kind 取 null（旧壳遇到新 kind 不崩、只是不标）。

export type ExecutionTarget =
  | { readonly kind: "computer" }
  | { readonly kind: "desktop"; readonly nodeId: string; readonly name: string };

export const ExecutionTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("computer") }),
  z.strictObject({
    kind: z.literal("desktop"),
    nodeId: z.string().min(1),
    name: z.string().min(1),
  }),
]);

/** 云电脑卡恒用的执行端（单例，避免逐卡新建对象）。 */
export const COMPUTER_EXECUTION_TARGET: ExecutionTarget = { kind: "computer" };
