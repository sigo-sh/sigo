import { z } from "zod";

import { controlHolderSchema } from "./control-holder.ts";
import { terminalProgramSchema } from "./programs.ts";
import { referencePart, terminalReferenceSchema, type TerminalReference } from "./reference.ts";

export { terminalProgramSchema, type TerminalProgram } from "./programs.ts";
export { shownTitle, tabLabel, type TabLabelTerminal } from "./tab-label.ts";

export { sameTerminalReference } from "./reference.ts";
export { terminalReferenceSchema, type TerminalReference };
export * from "./control-holder.ts";
export * from "./inbox.ts";
export * from "./handoff.ts";
export * from "./quick-reply.ts";
export * from "./inbox-arrangement.ts";
export * from "./records.ts";
export * from "./record-port.ts";

export const MAX_TERMINAL_INPUT_BYTES = 2304;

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
  since: z.ZodNullable<z.ZodNumber>;
  why: z.ZodNullable<z.ZodString>;
  host: z.ZodNullable<z.ZodString>;
  version: z.ZodNullable<z.ZodString>;
}> = z.object({
  id: referencePart,
  name: z.string().min(1).max(256),
  state: z.string().min(1).max(32),
  since: z.number().int().nonnegative().nullable(),
  why: z.string().max(4096).nullable(),
  host: z.string().max(256).nullable(),
  version: z.string().max(64).nullable(),
});
export type TerminalMachine = z.infer<typeof coreMachineSchema>;

export const coreDirectorySchema: z.ZodObject<{
  coreId: z.ZodString;
  name: z.ZodDefault<z.ZodString>;
  machine: z.ZodOptional<typeof coreMachineSchema>;
  terminals: z.ZodArray<typeof terminalSchema>;
}> = z.object({
  coreId: referencePart,
  /** core 的展示名（socket 文件名或机器名）；同一台电脑上出现同名 Space 时用它区分，界面不显示 coreId。 */
  name: z.string().max(256).default(""),
  /** 远端 `hc machine` 目标；本机 core 不带。 */
  machine: coreMachineSchema.optional(),
  terminals: z.array(terminalSchema),
});

export const terminalDirectorySchema: z.ZodObject<{
  environmentId: z.ZodString;
  name: z.ZodDefault<z.ZodString>;
  cores: z.ZodArray<typeof coreDirectorySchema>;
}> = z.object({
  environmentId: referencePart,
  /** 电脑名（环境的主机名，与挂账号时同一来源），侧栏 Spaces 分组头显示它。 */
  name: z.string().max(64).default(""),
  cores: z.array(coreDirectorySchema),
});

export type TerminalDirectory = z.infer<typeof terminalDirectorySchema>;

/** `/api/terminal/rerun` 的回复：重新运行起的新终端地址（同一 core），布局里的窗格已改显示它。 */
export const terminalRerunReceiptSchema: z.ZodObject<{ address: z.ZodString }> = z.object({
  address: referencePart,
});
export type TerminalRerunReceipt = z.infer<typeof terminalRerunReceiptSchema>;

/** 一次补拉更早历史最多要这么多行（core 没有按偏移分页，只能从底部往上整段读）。 */
export const MAX_TERMINAL_HISTORY_LINES = 50_000;

/**
 * `/api/terminal/history` 的请求（SIGO-287）：要 core 用 `terminal.read lines=N` 读出屏幕之上 `lines` 行历史加当前屏幕的
 * 纯文本。本地 VT 滚到顶后补拉更早输出用。
 */
export const terminalHistoryRequestSchema: z.ZodObject<{
  reference: typeof terminalReferenceSchema;
  lines: z.ZodNumber;
}> = z.object({
  reference: terminalReferenceSchema,
  lines: z.number().int().min(1).max(MAX_TERMINAL_HISTORY_LINES),
});
export type TerminalHistoryRequest = z.infer<typeof terminalHistoryRequestSchema>;

/** `/api/terminal/history` 的回复：core 读出的纯文本（最旧在前，行以 `\n` 分隔，末尾是当前屏幕）。 */
export const terminalHistoryReplySchema: z.ZodObject<{ text: z.ZodString }> = z.object({
  text: z.string().max(64 * 1024 * 1024),
});
export type TerminalHistoryReply = z.infer<typeof terminalHistoryReplySchema>;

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

export * from "./image-paste-contract.ts";
