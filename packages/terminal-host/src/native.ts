import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  TERMINAL_HOST_PROTOCOL,
  terminalControlStateSchema,
  terminalEndReasonSchema,
  terminalHostInfoSchema,
  type TerminalHostInfo,
  type TerminalHostMessage,
  type TerminalKeyEvent,
  type TerminalMouseEvent,
  type TerminalSelectEvent,
} from "./contract.ts";

/**
 * 加载结果：`source` 说明用的是哪一份原生模块——`env`（`SIGO_TERMINAL_HOST_NATIVE` 指定）、
 * `build`（本机装了 Zig 时 `pnpm build` 编出的 `dist/native/`）、`prebuilt`（`pnpm build` 按 prebuilds.json 下载的 `prebuilds/`）。
 */
export type LoadedTerminalHost =
  | {
      readonly kind: "loaded";
      readonly source: "env" | "build" | "prebuilt";
      readonly path: string;
      readonly info: TerminalHostInfo;
      readonly native: TerminalHostNative;
    }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface LoadOptions {
  /** 包根目录；默认是本包（`dist/` 的上一级）。 */
  root?: string;
  /** `<platform>-<arch>`；默认本进程的平台。 */
  target?: string;
  env?: Record<string, string | undefined>;
  /** 加载 `.node` 文件；默认 Node 的 require（N-API 模块在 Node 与 Electron 间 ABI 兼容）。 */
  require?: (path: string) => unknown;
}

const NATIVE_FILE = "terminal-host.node";

/** 订阅结束的原因（见 `terminalEndReasonSchema`）。 */
export type TerminalEndReason = Extract<TerminalHostMessage, { kind: "end" }>["reason"];

/** 接管通道的状态（见 `terminalControlStateSchema`）。 */
export type TerminalControlState = Extract<TerminalHostMessage, { kind: "control" }>["state"];

/**
 * 订阅推来的一件事：一份差分帧（ADR-0017 帧格式），或结束；SIGO-180 起还有接管通道的变化与每段输入的结果。
 */
export type NativeTerminalEvent =
  | { readonly kind: "frame"; readonly frame: Uint8Array }
  | {
      readonly kind: "route";
      readonly direct: boolean;
      readonly socket?: string;
      readonly machine?: { hostCoreId: string; name: string };
      readonly instance?: { pid: number; createdMs: number };
    }
  | {
      readonly kind: "search-display";
      readonly revision: number;
      readonly frames: number;
      readonly resumeId: number;
    }
  | { readonly kind: "end"; readonly reason: TerminalEndReason }
  | {
      readonly kind: "control";
      readonly state: TerminalControlState;
      readonly takeId: number;
      readonly automaticInput?: boolean;
    }
  | { readonly kind: "written"; readonly seq: number; readonly at: number }
  | { readonly kind: "unsent" | "unknown"; readonly seq: number };

/** 不接 core 的差分器：喂 VT 字节、取差分帧（契约测试与录制差分序列用）。 */
export interface NativeScreenDiffer {
  write(bytes: Uint8Array): void;
  resize(cols: number, rows: number): void;
  frames(): Uint8Array[];
  /** 下一批发整屏快照与历史重来（SIGO-181）。 */
  requestSnapshot(): void;
  /** 拉取序号 `first` 起的 `count` 行历史，下一批以页帧回（SIGO-181）。 */
  requestHistory(first: number, count: number): void;
  /** 按当前模式编码一次按键（SIGO-186）；不产生输出或事件不合规时为空。 */
  encodeKey(event: TerminalKeyEvent): Uint8Array;
  /** 按当前上报模式编码一次鼠标事件（SIGO-186）；程序没开上报或事件不合规时为空。 */
  encodeMouse(event: TerminalMouseEvent): Uint8Array;
  /** 选区手势（SIGO-192），结果未校验，经 `./gesture.ts` 的 `readSelectResult` 读。旧模块没有。 */
  select?(event: TerminalSelectEvent): unknown;
  /** 回看搜索（SIGO-192），结果经 `readSearchResult` 读。旧模块没有。 */
  search?(query: string, caseSensitive?: boolean): unknown;
  searchPage?(query: string, caseSensitive: boolean, start: number): unknown;
  /** 打开附加内容（SIGO-193）：链接区段、kitty 图片的放置 / 图片帧、剪贴板帧与 kitty 应答。 */
  enableExtras(): void;
  /** 渲染端的格子像素（SIGO-193，kitty 图片按它换算）。 */
  setCell(width: number, height: number): void;
  /** 取走要交给 core 的终端应答（只有 kitty 图片应答，SIGO-193）。 */
  takeReplies(): Uint8Array;
}

/** 订阅的出帧统计（SIGO-181）：收到的终端字节、批数 / 帧数 / 字节、单帧与单批最大字节数。 */
export interface NativeObservationStats {
  readonly bytesIn: number;
  readonly batches: number;
  readonly frames: number;
  readonly bytesOut: number;
  readonly maxFrame: number;
  readonly maxBatch: number;
}

/** 一条进行中的订阅。 */
export interface NativeObservation {
  /** 取消：随后收到一次 `end: "cancelled"`。 */
  close(): void;
  /** 渲染端画完一个显示帧（节拍）：有变化就出下一批（SIGO-181）。 */
  ready(): void;
  /** 暂停出帧，Host 照常维护状态（SIGO-181）。 */
  pause(): void;
  /** 恢复出帧：下一批是整屏快照加历史重来（SIGO-181）。 */
  resume(resumeId?: number): void;
  /** 拉取序号 `first` 起的 `count` 行历史，随下一批以页帧回（SIGO-181）。 */
  requestHistory(first: number, count: number): void;
  stats(): NativeObservationStats;
  /** 接管（SIGO-180）：同一条 core 连接上以这个网格 attach active 通道；已接管时只改尺寸。 */
  take(cols: number, rows: number, takeId: number): void;
  /** 写一段输入（SIGO-180），结果以 `written` / `unsent` 事件按 `seq` 报回。 */
  input(seq: number, bytes: Uint8Array): void;
  /** 旧原生模块没有这个能力。只有存在时端口才通告。 */
  guardedPaste?(seq: number, bytes: Uint8Array, takeId: number, bracketed: boolean): void;
  /**
   * 写一次按键（SIGO-186）：按 Host 那份 VT 此刻的模式编码后同 `input` 一样写给 core，结果按 `seq` 报回；
   * 不产生输出的按键报 `written`，事件不合规或还不知道终端状态时报 `unsent`。
   */
  key(seq: number, event: TerminalKeyEvent): void;
  /** 写一次鼠标上报（SIGO-186），规则同 {@link NativeObservation.key}。 */
  mouse(seq: number, event: TerminalMouseEvent): void;
  /** 接管中改 PTY 尺寸（SIGO-180）。 */
  resize(cols: number, rows: number): void;
  /** 接管中报焦点（SIGO-180）。 */
  focus(focused: boolean): void;
  /** 放开接管（SIGO-180）。 */
  release(): void;
  /** 选区手势（SIGO-192），结果未校验，经 `./gesture.ts` 的 `readSelectResult` 读。旧模块没有。 */
  select?(event: TerminalSelectEvent): unknown;
  /** 回看搜索（SIGO-192），结果经 `readSearchResult` 读。旧模块没有。 */
  search?(query: string, caseSensitive?: boolean): unknown;
  searchPage?(query: string, caseSensitive: boolean, start: number): unknown;
  /**
   * 渲染端的格子像素（设备像素，SIGO-193）：Host 的 VT 按它换算 kitty 图片，并经 FACTS 告诉 core
   * （core 据此回答程序的像素尺寸查询）。
   */
  cell(width: number, height: number): void;
}

/** 订阅选项（SIGO-181）。 */
export interface NativeObserveOptions {
  /** 本机桌面在 attach 成功后读取实际路由。 */
  readonly reportRoute?: boolean;
  readonly expectedPid?: number;
  readonly expectedCreatedMs?: number;
  /** 渲染端会发节拍（{@link NativeObservation.ready}），每个节拍最多出一批帧。 */
  readonly paced?: boolean;
  /** 附加内容（SIGO-193）：链接、kitty 图片、剪贴板帧，并把 kitty 应答交给 core。 */
  readonly extras?: boolean;
  /** 同一原生回调额外通告已出帧的搜索画面代次。 */
  readonly searchDisplay?: boolean;
}

/** Host 原生模块的能力：订阅终端（core 客户端 + 原生 VT + 差分）与离线差分器。 */
export interface TerminalHostNative {
  /** 依次连 `sockets`，取 core id 为 `coreId` 的那个，以 observe 方式 attach `address`。 */
  observeTerminal(
    sockets: readonly string[],
    coreId: string,
    address: string,
    onEvent: (event: NativeTerminalEvent) => void,
    options?: NativeObserveOptions,
  ): NativeObservation;
  createScreenDiffer(cols: number, rows: number): NativeScreenDiffer;
  validateClipboardImage?(this: void, data: Uint8Array, mime: string): Promise<boolean>;
}

/** napi-rs 生成的导出形状（`host_info` → `hostInfo`，`ScreenDiffer` 类，`observe_terminal` → `observeTerminal`）。 */
interface NativeExports {
  hostInfo(): unknown;
  observeTerminal(
    sockets: string[],
    coreId: string,
    address: string,
    onEvent: (event: unknown) => void,
    options?: NativeObserveOptions,
  ): NativeObservation;
  validateClipboardImage?(this: void, data: Uint8Array, mime: string): Promise<boolean>;
  ScreenDiffer: new (cols: number, rows: number) => NativeScreenDiffer;
}

function exportsFunction(exports: object, key: string): boolean {
  return typeof Reflect.get(exports, key) === "function";
}

function isNativeExports(exports: object): exports is NativeExports {
  if (
    !["hostInfo", "observeTerminal", "ScreenDiffer"].every((key) => exportsFunction(exports, key))
  )
    return false;
  // SIGO-186 起按键在 Host 编码：没有编码能力的旧模块按过旧处理。
  const differ: unknown = Reflect.get(exports, "ScreenDiffer");
  const prototype: unknown = typeof differ === "function" ? differ.prototype : undefined;
  return (
    typeof prototype === "object" &&
    prototype !== null &&
    exportsFunction(prototype, "encodeKey") &&
    exportsFunction(prototype, "encodeMouse") &&
    // SIGO-193：附加内容（链接、图片、剪贴板）。
    exportsFunction(prototype, "enableExtras")
  );
}

function readSeq(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** 原生回调交来的事件也当外部输入：形状不对就当连接出错。napi 把没有的字段给成 null 或不带。 */
function readEvent(event: unknown): NativeTerminalEvent {
  if (typeof event === "object" && event !== null) {
    if ("frame" in event && event.frame instanceof Uint8Array)
      return { kind: "frame", frame: event.frame };
    if ("direct" in event && typeof event.direct === "boolean") {
      const socket =
        "socket" in event && typeof event.socket === "string" ? event.socket : undefined;
      const machine =
        !event.direct &&
        "hostCoreId" in event &&
        typeof event.hostCoreId === "string" &&
        "machineName" in event &&
        typeof event.machineName === "string"
          ? { hostCoreId: event.hostCoreId, name: event.machineName }
          : undefined;
      const pid = "instancePid" in event ? readSeq(event.instancePid) : undefined;
      const createdMs = "instanceCreatedMs" in event ? readSeq(event.instanceCreatedMs) : undefined;
      return {
        kind: "route",
        direct: event.direct,
        ...(machine && { machine }),
        ...(socket && pid && createdMs !== undefined && { socket, instance: { pid, createdMs } }),
      };
    }
    if ("searchRevision" in event && event.searchRevision != null) {
      const revision = readSeq(event.searchRevision);
      const frames = "searchFrames" in event ? readSeq(event.searchFrames) : undefined;
      const resumeId = "searchResumeId" in event ? readSeq(event.searchResumeId) : undefined;
      if (revision !== undefined && frames !== undefined && resumeId !== undefined)
        return { kind: "search-display", revision, frames, resumeId };
    }
    if ("written" in event && event.written != null) {
      const seq = readSeq(event.written);
      const at = "at" in event ? event.at : undefined;
      if (seq !== undefined && typeof at === "number" && Number.isFinite(at))
        return { kind: "written", seq, at };
    }
    if ("unknown" in event) {
      const seq = readSeq(event.unknown);
      if (seq !== undefined) return { kind: "unknown", seq };
    }
    if ("unsent" in event && event.unsent != null) {
      const seq = readSeq(event.unsent);
      if (seq !== undefined) return { kind: "unsent", seq };
    }
    if ("control" in event && event.control != null) {
      const state = terminalControlStateSchema.safeParse(event.control);
      const takeId = "takeId" in event ? readSeq(event.takeId) : undefined;
      const automatic = "automaticInput" in event ? event.automaticInput : undefined;
      if (state.success && takeId !== undefined)
        return {
          kind: "control",
          state: state.data,
          takeId,
          ...(typeof automatic === "boolean" && { automaticInput: automatic }),
        };
    }
    if ("end" in event) {
      const reason = terminalEndReasonSchema.safeParse(event.end);
      if (reason.success) return { kind: "end", reason: reason.data };
    }
  }
  return { kind: "end", reason: "lost" };
}

/**
 * 原生模块的导出（napi-rs 把 `host_info` 导出为 `hostInfo`，`ScreenDiffer` 类、`observeTerminal` 同名）。
 * 读出版本并包好能力；缺导出或版本不合规时抛错。
 */
function readNative(exports: unknown): { info: TerminalHostInfo; native: TerminalHostNative } {
  if (typeof exports !== "object" || exports === null || !exportsFunction(exports, "hostInfo"))
    throw new Error("原生模块没有导出 hostInfo");
  if (!isNativeExports(exports))
    throw new Error(
      "原生模块没有导出 observeTerminal / ScreenDiffer、键鼠编码或附加内容（版本过旧）",
    );
  const rawInfo = exports.hostInfo();
  const info = terminalHostInfoSchema.safeParse(rawInfo);
  if (!info.success) throw new Error(`原生模块报出的版本不合规：${info.error.message}`);
  if (
    typeof rawInfo !== "object" ||
    rawInfo === null ||
    !("protocol" in rawInfo) ||
    rawInfo.protocol !== TERMINAL_HOST_PROTOCOL
  )
    throw new Error(`终端 Host 原生模块协议版本不匹配（需要 v${TERMINAL_HOST_PROTOCOL}）`);
  const { ScreenDiffer } = exports;
  return {
    info: info.data,
    native: {
      observeTerminal: (sockets, coreId, address, onEvent, options) =>
        exports.observeTerminal(
          [...sockets],
          coreId,
          address,
          (event) => onEvent(readEvent(event)),
          options && {
            ...(options.expectedPid !== undefined && { expectedPid: options.expectedPid }),
            ...(options.expectedCreatedMs !== undefined && {
              expectedCreatedMs: options.expectedCreatedMs,
            }),
            ...(options.reportRoute !== undefined && { reportRoute: options.reportRoute }),
            ...(options.paced !== undefined && { paced: options.paced }),
            ...(options.extras !== undefined && { extras: options.extras }),
            ...(options.searchDisplay !== undefined && { searchDisplay: options.searchDisplay }),
          },
        ),
      createScreenDiffer: (cols, rows) => new ScreenDiffer(cols, rows),
      ...(typeof exports.validateClipboardImage === "function" && {
        validateClipboardImage: exports.validateClipboardImage,
      }),
    },
  };
}

/**
 * 按「`SIGO_TERMINAL_HOST_NATIVE` → 本地构建 → 预编译包」找本平台的原生模块并加载，读出 Host 版本。
 * 找不到或加载失败时返回 `unavailable` 与原因，不抛错：桌面照常运行，终端走现有链路。
 */
export function loadTerminalHost({
  root = fileURLToPath(new URL("..", import.meta.url)),
  target = `${process.platform}-${process.arch}`,
  env = process.env,
  require = createRequire(import.meta.url),
}: LoadOptions = {}): LoadedTerminalHost {
  const given = env.SIGO_TERMINAL_HOST_NATIVE;
  const candidates = [
    ...(given ? [{ source: "env" as const, path: given }] : []),
    { source: "build" as const, path: join(root, "dist", "native", target, NATIVE_FILE) },
    { source: "prebuilt" as const, path: join(root, "prebuilds", target, NATIVE_FILE) },
  ];
  const found = candidates.find(
    (candidate) => candidate.source === "env" || existsSync(candidate.path),
  );
  if (!found)
    return {
      kind: "unavailable",
      reason: `${target} 没有终端 Host 预编译包，也没有本地构建（装 Zig 0.16 后运行 pnpm build，或按 README 拿预编译包）`,
    };
  try {
    const loaded = readNative(require(found.path));
    const extension = loaded.info.searchExtensionSha256;
    if (extension) {
      const bundledPin = new URL("./ghostty.json", import.meta.url);
      const pinFile = existsSync(bundledPin)
        ? bundledPin
        : new URL("../ghostty.json", import.meta.url);
      const pin: unknown = JSON.parse(readFileSync(pinFile, "utf8"));
      if (
        typeof pin !== "object" ||
        pin === null ||
        !("searchExtensionSha256" in pin) ||
        pin.searchExtensionSha256 !== extension ||
        !("commit" in pin) ||
        pin.commit !== loaded.info.ghostty.commit
      )
        throw new Error("Host 的 Ghostty 提交或搜索扩展身份与锁定值不符");
    } else if (found.source === "prebuilt") throw new Error("预编译 Host 缺少搜索扩展身份");
    return { kind: "loaded", ...found, ...loaded };
  } catch (error) {
    return {
      kind: "unavailable",
      reason: `加载 ${found.path} 失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
