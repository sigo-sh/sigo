import { z } from "zod";

/**
 * 终端 Host 端口上的线上结构（Host → 渲染端）。React-free，渲染端按外部输入校验。
 *
 * 每个窗口一条 MessagePort（ADR-0017）。控制消息是结构化克隆的普通对象，由这里的 schema 校验；
 * 终端数据（屏幕差分）走 ArrayBuffer 转移，帧格式由 SIGO-179 定稿后追加到 ADR-0017。
 */

/**
 * 端口协议版本。0 = 只有握手（SIGO-178）；1 = 订阅终端、屏幕差分帧 v1（SIGO-179，帧格式见 ADR-0017 与 `./frame.ts`）。
 * SIGO-181 在 1 上只追加：订阅选项 `paced` / `history`、请求 `ready` / `pause` / `resume` / `history`、历史帧（类型 4，
 * 只发给要了历史的订阅）。旧渲染端不发这些也收不到新帧，所以版本号不变。
 */
export const TERMINAL_HOST_PROTOCOL = 1 as const;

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

const subscriptionId: z.ZodString = z.string().min(1).max(64);
const referencePart: z.ZodString = z.string().min(1).max(256);

/**
 * 渲染端 → Host：订阅一个终端（observe，只看）或取消。`id` 由渲染端生成，同一条端口上唯一；
 * 订阅期间 Host 按显示帧节拍推差分帧，结束时推一次 `end`。
 *
 * SIGO-181 追加：
 * - `subscribe.paced`：渲染端每画完一个显示帧发一次 `ready`，Host 每个 `ready` 最多推一批帧（省略时按固定间隔合并）。
 * - `subscribe.history`：要历史帧（类型 4）；`history` 请求拉取序号 `first` 起的 `count` 行旧历史，Host 以页帧回。
 * - `pause` / `resume`：窗格隐藏时暂停推帧（Host 照常维护状态），恢复时先推整屏快照与历史重来。
 */
export type TerminalHostRequest =
  | {
      readonly kind: "subscribe";
      readonly id: string;
      readonly coreId: string;
      readonly address: string;
      readonly paced?: boolean | undefined;
      readonly history?: boolean | undefined;
    }
  | { readonly kind: "unsubscribe"; readonly id: string }
  | { readonly kind: "ready"; readonly id: string }
  | { readonly kind: "pause"; readonly id: string }
  | { readonly kind: "resume"; readonly id: string }
  | {
      readonly kind: "history";
      readonly id: string;
      readonly first: number;
      readonly count: number;
    };

/** 一次拉取最多的历史行数（与 Host 单页上限一致）。 */
export const TERMINAL_HISTORY_PAGE_MAX = 256;

export const terminalHostRequestSchema: z.ZodType<TerminalHostRequest> = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal("subscribe"),
      id: subscriptionId,
      coreId: referencePart,
      address: referencePart,
      paced: z.boolean().optional(),
      history: z.boolean().optional(),
    }),
    z.object({ kind: z.literal("unsubscribe"), id: subscriptionId }),
    z.object({ kind: z.literal("ready"), id: subscriptionId }),
    z.object({ kind: z.literal("pause"), id: subscriptionId }),
    z.object({ kind: z.literal("resume"), id: subscriptionId }),
    z.object({
      kind: z.literal("history"),
      id: subscriptionId,
      first: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      count: z.number().int().positive().max(TERMINAL_HISTORY_PAGE_MAX),
    }),
  ],
);

/** 订阅结束的原因：找不到 core 或终端、core 关了流（程序退出等）、连接意外断开、订阅方取消。 */
export const terminalEndReasonSchema: z.ZodEnum<{
  unavailable: "unavailable";
  closed: "closed";
  lost: "lost";
  cancelled: "cancelled";
}> = z.enum(["unavailable", "closed", "lost", "cancelled"]);

/**
 * Host → 渲染端（握手之后）：一份差分帧（ArrayBuffer，按 `decodeScreenFrame` 解），或订阅结束。
 * MessagePortMain 只能转移端口，帧按结构化克隆拷贝过去，不经 JSON 或 base64。
 */
export type TerminalHostMessage =
  | { readonly kind: "frame"; readonly id: string; readonly frame: ArrayBuffer }
  | {
      readonly kind: "end";
      readonly id: string;
      readonly reason: z.infer<typeof terminalEndReasonSchema>;
    };

export const terminalHostMessageSchema: z.ZodType<TerminalHostMessage> = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("frame"), id: subscriptionId, frame: z.instanceof(ArrayBuffer) }),
    z.object({ kind: z.literal("end"), id: subscriptionId, reason: terminalEndReasonSchema }),
  ],
);

export {
  ALTERNATE_SCREEN_BIT,
  DEFAULT_COLOR,
  decodeHostFrame,
  decodeScreenFrame,
  RGB_COLOR,
  SCREEN_FRAME_VERSION,
  SCREEN_MODES,
  ScreenFrameError,
  type HistoryFrame,
  type HostFrame,
  type ScreenCell,
  type ScreenColor,
  type ScreenCursor,
  type ScreenCursorStyle,
  type ScreenFrame,
  type ScreenLine,
} from "./frame.ts";
