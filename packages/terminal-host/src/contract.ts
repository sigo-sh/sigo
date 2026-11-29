import { z } from "zod";

/**
 * 终端 Host 端口上的线上结构（Host → 渲染端）。React-free，渲染端按外部输入校验。
 *
 * 每个窗口一条 MessagePort（ADR-0017）。控制消息是结构化克隆的普通对象，由这里的 schema 校验；
 * 终端数据（屏幕差分）走 ArrayBuffer 转移，帧格式由 SIGO-179 定稿后追加到 ADR-0017。
 */

/** 端口协议版本。0 = 只有握手（SIGO-178）；差分协议 v1 由 SIGO-179 升到 1。 */
export const TERMINAL_HOST_PROTOCOL = 0 as const;

/** Host 自报的版本：Host 自己与链接进来的 Ghostty。 */
export interface TerminalHostInfo {
  readonly version: string;
  readonly ghostty: {
    readonly version: string;
    readonly commit: string;
    readonly libVersion: string;
    readonly optimize: "Debug" | "ReleaseSafe" | "ReleaseSmall" | "ReleaseFast";
  };
}

export const terminalHostInfoSchema: z.ZodType<TerminalHostInfo> = z.object({
  version: z.string().min(1),
  ghostty: z.object({
    /** Ghostty 版本（锁定提交的 build.zig.zon，如 `1.3.2-dev`）。 */
    version: z.string().min(1),
    /** 锁定的 Ghostty 提交（与 herdr-core 一致）。 */
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    /** libghostty-vt 运行时自报的库版本。 */
    libVersion: z.string().min(1),
    /** libghostty-vt 运行时自报的编译优化档。 */
    optimize: z.enum(["Debug", "ReleaseSafe", "ReleaseSmall", "ReleaseFast"]),
  }),
});

/**
 * 端口上的首条消息：`hello` 带 Host 版本；`unavailable` 表示这台机器上原生模块加载不了
 * （没有本平台的预编译包、也没有本地构建），桌面照常运行，终端走现有链路。
 */
export type TerminalHostGreeting =
  | {
      readonly kind: "hello";
      readonly protocol: typeof TERMINAL_HOST_PROTOCOL;
      readonly host: TerminalHostInfo;
    }
  | { readonly kind: "unavailable"; readonly reason: string };

export const terminalHostGreetingSchema: z.ZodType<TerminalHostGreeting> = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal("hello"),
      protocol: z.literal(TERMINAL_HOST_PROTOCOL),
      host: terminalHostInfoSchema,
    }),
    z.object({ kind: z.literal("unavailable"), reason: z.string() }),
  ],
);
