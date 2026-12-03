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
 * SIGO-229 升到 2：take 与接管状态带同一 takeId；帧格式保持 v1。
 */
export const TERMINAL_HOST_PROTOCOL = 2 as const;

/** Host 自报的版本：Host 自己与链接进来的 Ghostty。 */
export interface TerminalHostInfo {
  readonly version: string;
  readonly legacyEditing?: boolean | undefined;
  readonly searchExtensionSha256?: string | undefined;
  readonly searchPaging?: true | undefined;
  readonly ghostty: {
    readonly version: string;
    readonly commit: string;
    readonly libVersion: string;
    readonly optimize: "Debug" | "ReleaseSafe" | "ReleaseSmall" | "ReleaseFast";
  };
}

export const terminalHostInfoSchema: z.ZodType<TerminalHostInfo> = z.object({
  version: z.string().min(1),
  legacyEditing: z.boolean().optional(),
  searchPaging: z.literal(true).optional(),
  searchExtensionSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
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

/** 端口上一段输入的上限（字节）。渲染端另按 `MAX_TERMINAL_INPUT_BYTES` 拦过长输入，这里只防坏消息。 */
export const MAX_TERMINAL_HOST_INPUT_BYTES: number = 64 * 1024;
export const terminalHostPasteFields: {
  id: z.ZodString;
  seq: z.ZodNumber;
  takeId: z.ZodNumber;
  bracketed: z.ZodBoolean;
} = {
  id: subscriptionId,
  seq: z.number().int().min(0).max(0xffffffff),
  takeId: z.number().int().min(0).max(0xffffffff),
  bracketed: z.boolean(),
};

const gridPart: z.ZodNumber = z.number().int().min(1).max(65535);
const inputSeq: z.ZodNumber = z.number().int().min(0).max(0xffffffff);

/**
 * 修饰键位（SIGO-186，与 libghostty-vt `GhosttyMods` 同值）：按键与鼠标事件的 `mods` 按位或。
 */
export const TERMINAL_KEY_MODS = {
  shift: 1,
  ctrl: 2,
  alt: 4,
  super: 8,
  capsLock: 16,
  numLock: 32,
} as const;

/**
 * 一次按键（语义化，SIGO-186）：渲染端只说「按了什么键」，Host 按自己那份 VT 此刻的模式（应用光标、
 * kitty 键盘协议、modifyOtherKeys……）编码成字节。
 * - `code`：W3C `KeyboardEvent.code`（物理键，与布局无关）。
 * - `text`：这次按键产生的文字；功能键省略。粘贴与输入法提交不走这里，仍按文本发 `input`。
 * - `unshifted`：不按 Shift 时这个键的码点（kitty 协议用）；省略时 Host 按美式布局补。
 */
export interface TerminalKeyEvent {
  readonly action: "press" | "repeat" | "release";
  readonly code: string;
  readonly mods: number;
  readonly text?: string | undefined;
  readonly unshifted?: number | undefined;
  readonly legacyEdit?: TerminalLegacyEdit | undefined;
}

const terminalLegacyEdits = [
  "word-left",
  "word-right",
  "delete-word",
  "line-start",
  "line-end",
  "delete-line",
] as const;
export type TerminalLegacyEdit = (typeof terminalLegacyEdits)[number];
const terminalLegacyEditSchema: z.ZodType<TerminalLegacyEdit> = z.enum(terminalLegacyEdits);

/**
 * 一次鼠标事件（语义化，SIGO-186）：位置是相对网格左上角的 CSS 像素，连同渲染端当时的格子尺寸
 * （Host 据此换算格子与 SGR-Pixels 坐标）。不按键的移动省略 `button`；滚轮是 `wheelUp` / `wheelDown` 的按下。
 */
export interface TerminalMouseEvent {
  readonly action: "press" | "release" | "motion";
  readonly button?: "left" | "middle" | "right" | "wheelUp" | "wheelDown" | undefined;
  readonly mods: number;
  readonly x: number;
  readonly y: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
}

/**
 * 一次选区手势（SIGO-192）：Host 用 libghostty-vt 的选区手势状态机算（连击数、按词 / 按行、半格规则、矩形），
 * 与 Ghostty 一致。`row` 是指针下那一行的历史序号（与历史帧同一套：活动区第 r 行 = 历史末尾 + r，备用屏同理），
 * `col` 是列；`x` / `y` 是视口里按格算的位置（带格内小数）；`rows` 是视口行数；`time` 是单调毫秒（连击判断）；
 * `rectangle` 拖成矩形（Ghostty：macOS 按 Option，其余 Ctrl+Alt）；`output` 三击选命令输出（按 Ctrl / ⌘）。
 */
export interface TerminalSelectEvent {
  readonly action: "press" | "drag" | "release";
  readonly row: number;
  readonly col: number;
  readonly x: number;
  readonly y: number;
  readonly rows: number;
  readonly time?: number | undefined;
  readonly rectangle?: boolean | undefined;
  readonly output?: boolean | undefined;
}

/** Host 给出的一段选区或一个搜索匹配：两端都含、起点在前，行是历史序号（SIGO-192）。 */
export interface TerminalHostSelection {
  readonly start: { readonly row: number; readonly col: number };
  readonly end: { readonly row: number; readonly col: number };
  readonly rectangle: boolean;
}

/** 回看搜索每页最多回的匹配数（与 Host 一致）。 */
export const MAX_TERMINAL_SEARCH_MATCHES = 1000;
/** 搜索关键词的上限（UTF-16 码元）。 */
export const MAX_TERMINAL_SEARCH_QUERY = 1024;
/** 只读搜索能力独立协商，Host v2 的写入契约保持原版本。 */
export const TERMINAL_HOST_SEARCH_PROTOCOL = 1 as const;

export interface TerminalSearchOptions {
  /** 省略时 ASCII 不区分大小写，其余字节原样匹配。 */
  readonly caseSensitive?: boolean | undefined;
  readonly page?: TerminalSearchPage | undefined;
}

/** 当前订阅的匹配编号；后续页必须携带首次查询回执里的快照。 */
export interface TerminalSearchPage {
  readonly index: number;
  readonly snapshot?: string | undefined;
}

/** 在该次匹配快照中的半开范围，按最新到最旧、从零编号。 */
export interface TerminalSearchRange {
  readonly start: number;
  readonly end: number;
}

export const terminalSearchFields: {
  query: z.ZodString;
  caseSensitive: z.ZodOptional<z.ZodBoolean>;
  page: z.ZodOptional<z.ZodType<TerminalSearchPage>>;
} = {
  query: z.string().max(MAX_TERMINAL_SEARCH_QUERY),
  caseSensitive: z.boolean().optional(),
  page: z
    .object({
      index: z.int().min(0).max(0xffff_ffff),
      snapshot: z.uuid().optional(),
    })
    .refine(({ index, snapshot }) => index === 0 || snapshot !== undefined)
    .optional(),
};

const sequenceRow: z.ZodNumber = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const gridCol: z.ZodNumber = z.number().int().min(0).max(65535);
const cellPosition: z.ZodNumber = z.number().finite().min(0).max(1e6);

export const terminalSelectEventSchema: z.ZodType<TerminalSelectEvent> = z.object({
  action: z.enum(["press", "drag", "release"]),
  row: sequenceRow,
  col: gridCol,
  x: cellPosition,
  y: cellPosition,
  rows: z.number().int().min(1).max(65535),
  time: z.number().finite().nonnegative().optional(),
  rectangle: z.boolean().optional(),
  output: z.boolean().optional(),
});

const hostPoint = z.object({ row: sequenceRow, col: gridCol });

export const terminalHostSelectionSchema: z.ZodType<TerminalHostSelection> = z.object({
  start: hostPoint,
  end: hostPoint,
  rectangle: z.boolean(),
});

export const terminalSearchMatchSchema: z.ZodType<TerminalHostSelection> =
  terminalHostSelectionSchema.refine(
    ({ start, end }) => start.row < end.row || (start.row === end.row && start.col <= end.col),
  );

const searchRevision: z.ZodNumber = z.int().min(0).max(0xffff_ffff);

/** 一次按键最多带的文字（字符，按 UTF-16 计两倍）：按键只产生一两个字素，长文本走 `input`。 */
const MAX_KEY_TEXT = 32;
const modsPart: z.ZodNumber = z.number().int().min(0).max(63);
const pixel: z.ZodNumber = z.number().finite().min(-1e6).max(1e6);
/** 格子的设备像素（SIGO-193 `cell` 请求）。 */
const cellPart: z.ZodNumber = z.number().int().min(1).max(1024);
const cellPixels: z.ZodNumber = z.number().finite().positive().max(1e4);

export const terminalKeyEventSchema: z.ZodType<TerminalKeyEvent> = z.object({
  action: z.enum(["press", "repeat", "release"]),
  code: z.string().min(1).max(64),
  mods: modsPart,
  // 按 UTF-16 码元数限长即可：只为挡住把长文本塞进按键的坏消息。
  text: z
    .string()
    .min(1)
    .max(MAX_KEY_TEXT * 2)
    .optional(),
  unshifted: z.number().int().min(1).max(0x10ffff).optional(),
  legacyEdit: terminalLegacyEditSchema.optional(),
});

export const terminalMouseEventSchema: z.ZodType<TerminalMouseEvent> = z.object({
  action: z.enum(["press", "release", "motion"]),
  button: z.enum(["left", "middle", "right", "wheelUp", "wheelDown"]).optional(),
  mods: modsPart,
  x: pixel,
  y: pixel,
  cellWidth: cellPixels,
  cellHeight: cellPixels,
});

/**
 * 渲染端 → Host：订阅一个终端（observe，只看）或取消。`id` 由渲染端生成，同一条端口上唯一；
 * 订阅期间 Host 按显示帧节拍推差分帧，结束时推一次 `end`。
 *
 * SIGO-181 追加：
 * - `subscribe.paced`：渲染端每画完一个显示帧发一次 `ready`，Host 每个 `ready` 最多推一批帧（省略时按固定间隔合并）。
 * - `subscribe.history`：要历史帧（类型 4）；`history` 请求拉取序号 `first` 起的 `count` 行旧历史，Host 以页帧回。
 * - `pause` / `resume`：窗格隐藏时暂停推帧（Host 照常维护状态），恢复时先推整屏快照与历史重来。
 * 输入与接管（SIGO-180）走同一条端口、同一个订阅 `id`，Host 按收到的顺序写给 core：
 * `take` 以本窗格网格接管（已接管时只改尺寸）、`input` 写一段输入（`seq` 由渲染端递增，结果按它报回）、
 * `resize` 接管中改尺寸、`focus` 接管中报焦点、`release` 放开接管。接管判断（隐式接管、获得注意、后台
 * 保留）仍由工作台做，Host 只执行。
 * SIGO-186 追加：`key` / `mouse` 写一次语义化按键 / 鼠标事件，Host 按自己那份 VT 此刻的模式编码后与 `input`
 * 同样写给 core、同样按 `seq` 报结果（不产生输出的事件也报 `written`）。粘贴、输入法提交仍发 `input`。
 * SIGO-193 追加：`subscribe.extras` 要附加内容（帧尾链接区段、kitty 图片的放置 / 图片帧、OSC 52 剪贴板帧，Host 并把
 * kitty 图片应答经接管通道交给 core）；`cell` 报本窗格格子的设备像素（kitty 图片按它换算，接管时经 FACTS 告诉 core）。
 */
export const screenControlVersionSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
  visibilityRevision: z.ZodNumber;
}> = z.object({
  streamId: z.uuid(),
  generation: z.uuid(),
  visibilityRevision: z.int().nonnegative(),
});
export type ScreenControlVersion = z.infer<typeof screenControlVersionSchema>;

export const terminalHostTakeSchema: z.ZodObject<{
  kind: z.ZodLiteral<"take">;
  id: z.ZodString;
  cols: z.ZodNumber;
  rows: z.ZodNumber;
  takeId: z.ZodNumber;
  screen: z.ZodOptional<typeof screenControlVersionSchema>;
}> = z.object({
  kind: z.literal("take"),
  id: subscriptionId,
  cols: gridPart,
  rows: gridPart,
  takeId: inputSeq,
  screen: screenControlVersionSchema.optional(),
});

export type ScreenTakeResult =
  | { status: 200; generation: string; receipt: string }
  | { status: 409; error: "control_changed" }
  | { status: 403; error: "control_denied" };

const screenTakeResultSchema: z.ZodType<ScreenTakeResult> = z.discriminatedUnion("status", [
  z.object({ status: z.literal(200), generation: z.uuid(), receipt: z.uuid() }),
  z.object({ status: z.literal(409), error: z.literal("control_changed") }),
  z.object({ status: z.literal(403), error: z.literal("control_denied") }),
]);

export type TerminalHostRequest =
  | {
      readonly kind: "subscribe";
      readonly id: string;
      readonly coreId: string;
      readonly address: string;
      readonly paced?: boolean | undefined;
      readonly history?: boolean | undefined;
      readonly extras?: boolean | undefined;
      readonly searchPaging?: boolean | undefined;
    }
  | { readonly kind: "unsubscribe"; readonly id: string }
  | { readonly kind: "ready"; readonly id: string }
  | { readonly kind: "pause"; readonly id: string }
  | Readonly<z.infer<typeof terminalHostResumeSchema>>
  | {
      readonly kind: "history";
      readonly id: string;
      readonly first: number;
      readonly count: number;
    }
  | Readonly<z.infer<typeof terminalHostTakeSchema>>
  | {
      readonly kind: "input";
      readonly id: string;
      readonly seq: number;
      readonly data: ArrayBuffer;
    }
  | {
      readonly kind: "guarded-paste";
      readonly id: string;
      readonly seq: number;
      readonly takeId: number;
      readonly bracketed: boolean;
      readonly data: ArrayBuffer;
    }
  | { readonly kind: "resize"; readonly id: string; readonly cols: number; readonly rows: number }
  | { readonly kind: "focus"; readonly id: string; readonly focused: boolean }
  | { readonly kind: "release"; readonly id: string }
  | {
      readonly kind: "key";
      readonly id: string;
      readonly seq: number;
      readonly event: TerminalKeyEvent;
    }
  | {
      readonly kind: "mouse";
      readonly id: string;
      readonly seq: number;
      readonly event: TerminalMouseEvent;
    }
  /** SIGO-192：选区手势与回看搜索（只读，不经接管）；`seq` 由渲染端递增，结果按它报回。 */
  | {
      readonly kind: "select";
      readonly id: string;
      readonly seq: number;
      readonly event: TerminalSelectEvent;
    }
  | (TerminalSearchOptions & {
      readonly kind: "search";
      readonly id: string;
      readonly seq: number;
      readonly query: string;
    })
  | { readonly kind: "cell"; readonly id: string; readonly width: number; readonly height: number };

/** 一次拉取最多的历史行数（与 Host 单页上限一致）。 */
export const TERMINAL_HISTORY_PAGE_MAX = 256;
export const TERMINAL_RESUME_ID_MAX = 65_535;
export const terminalHostResumeSchema: z.ZodObject<{
  kind: z.ZodLiteral<"resume">;
  id: z.ZodString;
  resumeId: z.ZodOptional<z.ZodNumber>;
}> = z.object({
  kind: z.literal("resume"),
  id: subscriptionId,
  resumeId: z.number().int().min(1).max(TERMINAL_RESUME_ID_MAX).optional(),
});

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
      extras: z.boolean().optional(),
      searchPaging: z.boolean().optional(),
    }),
    z.object({ kind: z.literal("unsubscribe"), id: subscriptionId }),
    z.object({ kind: z.literal("ready"), id: subscriptionId }),
    z.object({ kind: z.literal("pause"), id: subscriptionId }),
    terminalHostResumeSchema,
    z.object({
      kind: z.literal("history"),
      id: subscriptionId,
      first: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      count: z.number().int().positive().max(TERMINAL_HISTORY_PAGE_MAX),
    }),
    terminalHostTakeSchema,
    z.object({
      kind: z.literal("input"),
      id: subscriptionId,
      seq: inputSeq,
      data: z
        .instanceof(ArrayBuffer)
        .refine((data) => data.byteLength <= MAX_TERMINAL_HOST_INPUT_BYTES),
    }),
    z.object({
      kind: z.literal("guarded-paste"),
      ...terminalHostPasteFields,
      data: z
        .instanceof(ArrayBuffer)
        .refine((data) => data.byteLength <= MAX_TERMINAL_HOST_INPUT_BYTES),
    }),
    z.object({ kind: z.literal("resize"), id: subscriptionId, cols: gridPart, rows: gridPart }),
    z.object({ kind: z.literal("focus"), id: subscriptionId, focused: z.boolean() }),
    z.object({ kind: z.literal("release"), id: subscriptionId }),
    z.object({
      kind: z.literal("key"),
      id: subscriptionId,
      seq: inputSeq,
      event: terminalKeyEventSchema,
    }),
    z.object({
      kind: z.literal("mouse"),
      id: subscriptionId,
      seq: inputSeq,
      event: terminalMouseEventSchema,
    }),
    z.object({
      kind: z.literal("select"),
      id: subscriptionId,
      seq: inputSeq,
      event: terminalSelectEventSchema,
    }),
    z.object({
      kind: z.literal("search"),
      id: subscriptionId,
      seq: inputSeq,
      ...terminalSearchFields,
    }),
    z.object({ kind: z.literal("cell"), id: subscriptionId, width: cellPart, height: cellPart }),
  ],
);

/** 接管通道的状态：建立了；core 拒绝接管（终端不在、已结束）；core 关了通道或连接断开。 */
export const terminalControlStateSchema: z.ZodEnum<{
  active: "active";
  unavailable: "unavailable";
  lost: "lost";
}> = z.enum(["active", "unavailable", "lost"]);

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
  | {
      readonly kind: "route";
      readonly id: string;
      readonly direct: boolean;
      readonly proof?: string | undefined;
    }
  | { readonly kind: "guarded-paste-ready"; readonly id: string }
  | { readonly kind: "legacy-edit-ready"; readonly id: string }
  | {
      readonly kind: "search-ready";
      readonly id: string;
      readonly version: typeof TERMINAL_HOST_SEARCH_PROTOCOL;
      readonly extensionSha256: string;
      /** 旧端口忽略这个字段，仍能使用基础只读搜索。 */
      readonly paging?: true | undefined;
    }
  | {
      readonly kind: "search-display";
      readonly id: string;
      readonly revision: number;
      readonly frames: number;
      readonly resumeId: number;
    }
  | { readonly kind: "frame"; readonly id: string; readonly frame: ArrayBuffer }
  | {
      readonly kind: "end";
      readonly id: string;
      readonly reason: z.infer<typeof terminalEndReasonSchema>;
    }
  /** 接管通道的变化（SIGO-180）；`automaticInput` 是 core 对 AUTOMATIC_INPUT 的协商结果（只在 active 时带）。 */
  | {
      readonly kind: "control";
      readonly id: string;
      readonly state: z.infer<typeof terminalControlStateSchema>;
      readonly takeId: number;
      readonly automaticInput?: boolean | undefined;
    }
  /** 这段输入已写进 core 的 socket；`at` 是写完时的墙钟毫秒（按键延迟追踪的 `core` 点位）。 */
  | {
      readonly kind: "written";
      readonly id: string;
      readonly seq: number;
      readonly at: number;
      readonly requestId?: number | undefined;
    }
  /** 这段输入没有发出（没在接管、接管失败或连接断开）。已写出但结果未知的输入不会出现在这里，也不重放。 */
  | {
      readonly kind: "unsent" | "unknown";
      readonly id: string;
      readonly seq: number;
      readonly requestId?: number | undefined;
    }
  | {
      readonly kind: "screen-take";
      readonly id: string;
      readonly requestId: number;
      readonly result: ScreenTakeResult;
    }
  /** 选区手势的结果（SIGO-192）：此刻的选区（没有为 null）、连击数；松开时带复制文字（Ghostty 的写法）。 */
  | {
      readonly kind: "selection";
      readonly id: string;
      readonly seq: number;
      readonly selection: TerminalHostSelection | null;
      readonly clicks: number;
      readonly text?: string | undefined;
    }
  /** 回看搜索的结果：总数与当前页（最新在前）。 */
  | {
      readonly kind: "matches";
      readonly id: string;
      readonly seq: number;
      readonly total: number;
      readonly matches: readonly TerminalHostSelection[];
      /** 旧 v2 Host 省略此字段，隐含从零开始返回。 */
      readonly range?: TerminalSearchRange | undefined;
      readonly snapshot?: string | undefined;
      readonly display?: number | undefined;
      readonly status?: "unavailable" | "error" | "stale" | "pending" | undefined;
    };

export const terminalHostMessageSchema: z.ZodType<TerminalHostMessage> = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal("route"),
      id: subscriptionId,
      direct: z.boolean(),
      proof: z.string().max(2048).optional(),
    }),
    z.object({ kind: z.literal("guarded-paste-ready"), id: subscriptionId }),
    z.object({ kind: z.literal("legacy-edit-ready"), id: subscriptionId }),
    z.object({
      kind: z.literal("search-ready"),
      id: subscriptionId,
      version: z.literal(TERMINAL_HOST_SEARCH_PROTOCOL),
      extensionSha256: z.string().regex(/^[0-9a-f]{64}$/),
      paging: z.literal(true).optional(),
    }),
    z.object({
      kind: z.literal("search-display"),
      id: subscriptionId,
      revision: searchRevision,
      frames: z.int().nonnegative(),
      resumeId: z.int().min(0).max(TERMINAL_RESUME_ID_MAX),
    }),
    z.object({ kind: z.literal("frame"), id: subscriptionId, frame: z.instanceof(ArrayBuffer) }),
    z.object({ kind: z.literal("end"), id: subscriptionId, reason: terminalEndReasonSchema }),
    z.object({
      kind: z.literal("control"),
      id: subscriptionId,
      state: terminalControlStateSchema,
      takeId: inputSeq,
      automaticInput: z.boolean().optional(),
    }),
    z.object({
      kind: z.literal("written"),
      id: subscriptionId,
      seq: inputSeq,
      at: z.number().finite(),
      requestId: z.int().positive().optional(),
    }),
    z.object({
      kind: z.literal("unsent"),
      id: subscriptionId,
      seq: inputSeq,
      requestId: z.int().positive().optional(),
    }),
    z.object({
      kind: z.literal("unknown"),
      id: subscriptionId,
      seq: inputSeq,
      requestId: z.int().positive().optional(),
    }),
    z.object({
      kind: z.literal("screen-take"),
      id: subscriptionId,
      requestId: z.int().positive(),
      result: screenTakeResultSchema,
    }),
    z.object({
      kind: z.literal("selection"),
      id: subscriptionId,
      seq: inputSeq,
      selection: terminalHostSelectionSchema.nullable(),
      clicks: z.number().int().min(0).max(255),
      text: z.string().optional(),
    }),
    z
      .object({
        kind: z.literal("matches"),
        id: subscriptionId,
        seq: inputSeq,
        total: z.number().int().nonnegative(),
        matches: z.array(terminalSearchMatchSchema).max(MAX_TERMINAL_SEARCH_MATCHES),
        range: z.object({ start: z.int().nonnegative(), end: z.int().nonnegative() }).optional(),
        snapshot: z.uuid().optional(),
        display: searchRevision.optional(),
        status: z.enum(["unavailable", "error", "stale", "pending"]).optional(),
      })
      .refine(({ range, total, matches, snapshot, display, status }) => {
        if ((snapshot === undefined) !== (display === undefined)) return false;
        if (status) return total === 0 && matches.length === 0 && !range && !snapshot;
        return range
          ? range.start + matches.length === range.end && range.end <= total
          : !snapshot && matches.length <= total;
      }),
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
  type ExtraFrame,
  type HistoryFrame,
  type HostFrame,
  type ImagePlacement,
  type ScreenCell,
  type ScreenColor,
  type ScreenCursor,
  type ScreenCursorStyle,
  type ScreenFrame,
  type ScreenLine,
} from "./frame.ts";
