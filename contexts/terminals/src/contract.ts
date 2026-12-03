import {
  directoryFreshnessSchema,
  localCoreStatusSchema,
  type DirectoryFreshness,
  type LocalCoreStatus,
} from "@sigo/environment/contract";
import { z } from "zod";

import { controlHolderSchema } from "./control-holder.ts";
import { terminalProgramSchema } from "./programs.ts";
import { referencePart, terminalReferenceSchema, type TerminalReference } from "./reference.ts";

export type { DirectoryFreshness, LocalCoreStatus };
export { terminalProgramSchema, type TerminalProgram } from "./programs.ts";
export { shownTitle, tabLabel, type TabLabelTerminal } from "./tab-label.ts";

export { sameTerminalReference } from "./reference.ts";
export { terminalReferenceSchema, type TerminalReference };
export * from "./control-holder.ts";
export * from "./inbox.ts";
export * from "./handoff.ts";
export * from "./quick-reply.ts";
export * from "./inbox-arrangement.ts";

export const MAX_TERMINAL_INPUT_BYTES = 2304;

/**
 * `/api/terminal/input` 回执的响应头：环境把字节写进 core 套接字时的墙钟毫秒（三位小数）。
 * 按键延迟追踪的 `core` 点位用它（SIGO-176）；中继隧道不转发响应头，经中继时没有。
 */
export const TERMINAL_INPUT_CORE_AT_HEADER = "x-sigo-core-at";

/** 解析 `TERMINAL_INPUT_CORE_AT_HEADER`：缺失或不是有限正数时为 undefined。 */
export function parseCoreAt(value: string | null): number | undefined {
  if (value === null || !/^\d+(\.\d+)?$/.test(value)) return undefined;
  const at = Number(value);
  return Number.isFinite(at) && at > 0 ? at : undefined;
}

export const terminalSchema: z.ZodObject<{
  address: z.ZodString;
  name: z.ZodDefault<z.ZodNullable<z.ZodString>>;
  title: z.ZodDefault<z.ZodString>;
  state: z.ZodEnum<{
    live: "live";
    finished: "finished";
  }>;
  cwd: z.ZodOptional<z.ZodString>;
  exitCode: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
  finishedAt: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
  program: z.ZodOptional<typeof terminalProgramSchema>;
}> = z.object({
  address: referencePart,
  name: z.string().nullable().default(null),
  title: z.string().default(""),
  state: z.enum(["live", "finished"]),
  /** 前台进程当前目录；窗格副标题据此找到 worktree。旧版 core 不带时为 undefined。 */
  cwd: z.string().max(4096).optional(),
  /**
   * 已结束终端的退出码（core run 结束后保留）；被信号结束时为 null。运行中的终端和旧版环境不带。
   * 窗格据此显示「进程已退出 · 代码 N」。
   */
  exitCode: z.number().int().nullable().optional(),
  /** 已结束终端的结束时间（毫秒时间戳）；不知道时不带。 */
  finishedAt: z.number().int().nonnegative().nullable().optional(),
  /**
   * 终端里跑的程序（Companion 按 herdr-app 的程序表认出）：标签没起名时据此显示。旧版 Companion 不带。
   */
  program: terminalProgramSchema.optional(),
});

/**
 * 一个 `hc machine` 目标（SIGO-200）：远端 core 的永久身份、本机 core 对它的称呼和连接状态。
 * 本机 core 没有这一项。
 */
export const coreMachineSchema: z.ZodObject<{
  id: z.ZodString;
  name: z.ZodString;
  state: z.ZodString;
  rawState: z.ZodOptional<z.ZodNullable<z.ZodString>>;
  since: z.ZodNullable<z.ZodNumber>;
  why: z.ZodNullable<z.ZodString>;
  host: z.ZodNullable<z.ZodString>;
  version: z.ZodNullable<z.ZodString>;
  generation: z.ZodOptional<z.ZodNumber>;
  lastSyncedAt: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
  expectedId: z.ZodOptional<z.ZodString>;
  actualId: z.ZodOptional<z.ZodString>;
}> = z.object({
  id: referencePart,
  name: z.string().min(1).max(256),
  state: z.string().min(1).max(32),
  rawState: z.string().min(1).max(32).nullable().optional(),
  since: z.number().int().nonnegative().nullable(),
  why: z.string().max(4096).nullable(),
  host: z.string().max(256).nullable(),
  version: z.string().max(64).nullable(),
  generation: z.number().int().nonnegative().optional(),
  lastSyncedAt: z.number().int().nonnegative().nullable().optional(),
  expectedId: referencePart.optional(),
  actualId: referencePart.optional(),
});
export type TerminalMachine = z.infer<typeof coreMachineSchema>;

export const coreDirectorySchema: z.ZodObject<{
  coreId: z.ZodString;
  name: z.ZodDefault<z.ZodString>;
  machine: z.ZodOptional<typeof coreMachineSchema>;
  freshness: z.ZodOptional<typeof directoryFreshnessSchema>;
  terminals: z.ZodArray<typeof terminalSchema>;
}> = z.object({
  coreId: referencePart,
  /** core 的展示名（socket 文件名或机器名）；同一台电脑上出现同名 Space 时用它区分，界面不显示 coreId。 */
  name: z.string().max(256).default(""),
  /** 远端 `hc machine` 目标；本机 core 不带。 */
  machine: coreMachineSchema.optional(),
  /** 该目标目录的新鲜度；单次目录读取超时但 core 会话仍活时为 `stale`。 */
  freshness: directoryFreshnessSchema.optional(),
  terminals: z.array(terminalSchema),
});

export const terminalDirectorySchema: z.ZodObject<{
  environmentId: z.ZodString;
  name: z.ZodDefault<z.ZodString>;
  freshness: z.ZodOptional<typeof directoryFreshnessSchema>;
  coreStatus: z.ZodOptional<typeof localCoreStatusSchema>;
  cores: z.ZodArray<typeof coreDirectorySchema>;
}> = z.object({
  environmentId: referencePart,
  /** 电脑名（环境的主机名，与挂账号时同一来源），侧栏 Spaces 分组头显示它。 */
  name: z.string().max(64).default(""),
  /** 本环境目录投影的整体新鲜度；任一本机 core 正在待同步时为 `stale` 或 `syncing`。 */
  freshness: directoryFreshnessSchema.optional(),
  /** 本机 core 共享控制会话状态；供工作台区分目录待同步与 core 真失联。 */
  coreStatus: localCoreStatusSchema.optional(),
  cores: z.array(coreDirectorySchema),
});

export type TerminalDirectory = z.infer<typeof terminalDirectorySchema>;

/** `/api/terminal/rerun` 的回复：重新运行起的新终端地址（同一 core），布局里的窗格已改显示它。 */
export const terminalRerunReceiptSchema: z.ZodObject<{ address: z.ZodString }> = z.object({
  address: referencePart,
});
export type TerminalRerunReceipt = z.infer<typeof terminalRerunReceiptSchema>;

const gridSchema: z.ZodObject<{
  cols: z.ZodNumber;
  rows: z.ZodNumber;
}> = z.object({
  cols: z.number().int().min(1).max(65535),
  rows: z.number().int().min(1).max(65535),
});

const controlVersionSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
}> = z.object({
  streamId: z.uuid(),
  generation: z.uuid(),
});
export type ControlVersion = z.infer<typeof controlVersionSchema>;
export type TerminalGrid = z.infer<typeof gridSchema>;

export const terminalVisibilitySchema: z.ZodObject<{
  streamId: z.ZodUUID;
  revision: z.ZodNumber;
  visible: z.ZodBoolean;
}> = z.object({ streamId: z.uuid(), revision: z.int().positive(), visible: z.boolean() });

/**
 * 接管请求。`delegated`（SIGO-180 本机主人；SIGO-189 起受信设备经远程 Host 通道）：输入与尺寸由桌面的终端 Host 在它自己的 core 连接上执行，
 * Companion 照常仲裁（推进代次、记接管者、推在场投影、收回别处的持有），只是不开 active 流。
 */
export const takeControlSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
  grid: z.ZodObject<{
    cols: z.ZodNumber;
    rows: z.ZodNumber;
  }>;
  delegated: z.ZodOptional<z.ZodBoolean>;
}> = controlVersionSchema.extend({
  grid: gridSchema,
  delegated: z.boolean().optional(),
});
export const terminalCommandSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      cols: z.ZodNumber;
      rows: z.ZodNumber;
      kind: z.ZodLiteral<"resize">;
    }>,
    z.ZodObject<{
      kind: z.ZodLiteral<"data">;
      data: z.ZodBase64;
    }>,
  ],
  "kind"
> = z.discriminatedUnion("kind", [
  gridSchema.extend({ kind: z.literal("resize") }),
  z.object({
    kind: z.literal("data"),
    data: z
      .base64()
      .min(4)
      .max(Math.ceil(MAX_TERMINAL_INPUT_BYTES / 3) * 4),
  }),
]);
export type TerminalCommand = z.infer<typeof terminalCommandSchema>;
export const terminalInputSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
  receipt: z.ZodUUID;
  command: z.ZodDiscriminatedUnion<
    [
      z.ZodObject<{
        cols: z.ZodNumber;
        rows: z.ZodNumber;
        kind: z.ZodLiteral<"resize">;
      }>,
      z.ZodObject<{
        kind: z.ZodLiteral<"data">;
        data: z.ZodBase64;
      }>,
    ],
    "kind"
  >;
}> = controlVersionSchema.extend({
  receipt: z.uuid(),
  command: terminalCommandSchema,
});
/**
 * 委托接管期间经 Sigo 的输入（SIGO-180）：字节由终端 Host 直接写给 core，Companion 只据此更新接管记录
 * （Inbox 的「谁处理了」），渲染端节流后报。
 */
export const terminalActivitySchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
  receipt: z.ZodUUID;
}> = controlVersionSchema.extend({ receipt: z.uuid() });

export const controlReceiptSchema: z.ZodObject<{
  generation: z.ZodUUID;
  receipt: z.ZodUUID;
}> = z.object({
  generation: z.uuid(),
  receipt: z.uuid(),
});
export type ControlReceipt = z.infer<typeof controlReceiptSchema>;

/** 在场投影里一个终端最多列出的查看者。 */
export const MAX_VIEWERS = 32;

export const terminalControlEventSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
  kind: z.ZodLiteral<"control">;
  owner: z.ZodEnum<{
    none: "none";
    self: "self";
    other: "other";
  }>;
  holder: z.ZodOptional<typeof controlHolderSchema>;
  viewers: z.ZodOptional<z.ZodArray<typeof controlHolderSchema>>;
  visibilityRevision: z.ZodOptional<z.ZodNumber>;
  imagePaste: z.ZodOptional<z.ZodLiteral<true>>;
}> = controlVersionSchema.extend({
  kind: z.literal("control"),
  owner: z.enum(["none", "self", "other"]),
  /** owner 为 other 时带上接手的一方。 */
  holder: controlHolderSchema.optional(),
  /**
   * 在场投影：此刻还有谁开着这个终端的查看流（不含收到事件的这一方）。只经受信的查看流下发；
   * 没有别人在看时省略。
   */
  viewers: z.array(controlHolderSchema).max(MAX_VIEWERS).optional(),
  visibilityRevision: z.int().positive().optional(),
  imagePaste: z.literal(true).optional(),
});
export type TerminalControlEvent = z.infer<typeof terminalControlEventSchema>;

export const terminalObserveEventSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      cols: z.ZodNumber;
      rows: z.ZodNumber;
      kind: z.ZodLiteral<"resize">;
    }>,
    typeof terminalControlEventSchema,
    z.ZodObject<{
      kind: z.ZodLiteral<"data">;
      data: z.ZodBase64;
    }>,
  ],
  "kind"
> = z.discriminatedUnion("kind", [
  gridSchema.extend({ kind: z.literal("resize") }),
  terminalControlEventSchema,
  z.object({ kind: z.literal("data"), data: z.base64() }),
]);

export function terminalHref(reference: TerminalReference): string {
  const query = new URLSearchParams({
    environment: reference.environmentId,
    core: reference.coreId,
    terminal: reference.address,
  });
  return `/?${query.toString()}`;
}

export function readTerminalLink(search: string):
  | {
      readonly kind: "directory";
      readonly reference?: never;
    }
  | {
      readonly kind: "terminal";
      readonly reference: {
        environmentId: string;
        coreId: string;
        address: string;
      };
    }
  | {
      readonly kind: "invalid";
      readonly reference?: never;
    } {
  const query = new URLSearchParams(search);
  const environment = query.getAll("environment");
  const core = query.getAll("core");
  const terminal = query.getAll("terminal");
  if (!environment.length && !core.length && !terminal.length)
    return { kind: "directory" } as const;

  const parsed = terminalReferenceSchema.safeParse({
    environmentId: environment.length === 1 ? environment[0] : undefined,
    coreId: core.length === 1 ? core[0] : undefined,
    address: terminal.length === 1 ? terminal[0] : undefined,
  });
  return parsed.success
    ? ({ kind: "terminal", reference: parsed.data } as const)
    : ({ kind: "invalid" } as const);
}

const MAX_EVENT_LENGTH = 6 * 1024 * 1024;

export async function* readTerminalEvents(chunks: AsyncIterable<string>): AsyncGenerator<
  | TerminalControlEvent
  | {
      cols: number;
      rows: number;
      kind: "resize";
    }
  | {
      kind: "data";
      data: string;
    },
  void,
  unknown
> {
  let pending = "";
  for await (const chunk of chunks) {
    pending += chunk;
    let start = 0;
    for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n", start)) {
      if (end - start > MAX_EVENT_LENGTH) throw new Error("Terminal event exceeds limit.");
      yield terminalObserveEventSchema.parse(JSON.parse(pending.slice(start, end)));
      start = end + 1;
    }
    pending = pending.slice(start);
    if (pending.length > MAX_EVENT_LENGTH) throw new Error("Terminal event exceeds limit.");
  }
  if (pending) throw new Error("Incomplete terminal event.");
}

export * from "./image-paste-contract.ts";
