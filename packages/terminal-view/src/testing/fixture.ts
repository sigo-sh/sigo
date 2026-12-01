// 接缝 A 测试夹具：只经公开接口挂载视图。终端状态是终端 Host 的屏幕镜像，帧由 Node 侧的原生差分器从测试
// 写的 VT 文本录出（testing/commands.ts）；画面交给记录用的渲染器替身，断言读它收到的外观与交互图层。
import { ScreenMirror } from "@sigo/terminal-host/client";
import { decodeHostFrame } from "@sigo/terminal-host/contract";
import type { TerminalKeyEvent, TerminalSelectEvent } from "@sigo/terminal-host/contract";
import { commands } from "vitest/browser";

import { mountTerminalView } from "../index.ts";
import type {
  ExternalRendererLook,
  ExternalRendererOverlay,
  ExternalTerminalModel,
  ExternalTerminalRenderer,
  TerminalInput,
  TerminalView,
  TerminalViewOptions,
} from "../index.ts";
import type { TerminalRange, TerminalViewHost } from "../index.ts";
import type { VtFrames } from "./commands.ts";

declare module "vitest/browser" {
  interface BrowserCommands {
    vtEncodeKeys(session: string, events: readonly TerminalKeyEvent[]): Promise<string[]>;
    vtFrames(session: string, text: string, cols: number, rows: number): Promise<VtFrames>;
    vtFramesBatch(
      session: string,
      texts: readonly string[],
      cols: number,
      rows: number,
    ): Promise<VtFrames[]>;
    vtResize(session: string, cols: number, rows: number): Promise<VtFrames>;
    vtClose(session: string): Promise<void>;
    vtSelect(
      session: string,
      event: TerminalSelectEvent,
    ): Promise<{
      selection: TerminalRange | null;
      clicks: number;
      text?: string;
    } | null>;
    vtSearch(
      session: string,
      query: string,
      caseSensitive?: boolean,
    ): Promise<{ total: number; matches: TerminalRange[] } | null>;
  }
}

/** 测试用主题：背景、前景与红色彼此远离。 */
export const TEST_THEME = {
  background: "#101010",
  foreground: "#f0f0f0",
  cursor: "#f0f0f0",
  red: "#ff0000",
} as const;

/** 渲染器替身：记下视图推来的容器、外观、交互图层与释放次数。 */
export class RecordingRenderer implements ExternalTerminalRenderer {
  container: HTMLElement | undefined;
  looks: ExternalRendererLook[] = [];
  overlays: ExternalRendererOverlay[] = [];
  releases = 0;

  attach(container: HTMLElement): void {
    this.container = container;
  }

  configure(look: ExternalRendererLook): void {
    this.looks.push(look);
  }

  overlay(state: ExternalRendererOverlay): void {
    this.overlays.push(state);
  }

  release(): void {
    this.releases += 1;
  }

  /** 最近一份交互图层。 */
  get layer(): ExternalRendererOverlay | undefined {
    return this.overlays.at(-1);
  }

  /** 最近一份外观。 */
  get last(): ExternalRendererLook | undefined {
    return this.looks.at(-1);
  }
}

export interface Mounted {
  host: HTMLElement;
  view: TerminalView;
  renderer: RecordingRenderer;
  /**
   * 输入事件的 `kind` 与 `data`（去掉随时间变化的 `at` 与语义化字段，便于按字面量比较；松开按键的 release
   * 事件不带字节，不收）。
   */
  inputs: TerminalInput[];
  /** 原样记录的输入事件（含 `at`、`key`、`mouse`）。 */
  rawInputs: TerminalInput[];
  /** 把记录下来的语义键交给同一份原生 VT 按当前协商模式编码。 */
  encodeKeys(): Promise<string[]>;
  /** 测试先撤下旧模式，直到调用方交付新快照。 */
  expectModeSnapshot(): void;
  /**
   * 写一段 VT 输出：经原生差分器录成帧，喂给镜像并 refresh（与工作台收到 Host 帧一样）。
   * 用自带替身镜像（`model` 选项）时不可用。
   */
  write(text: string): Promise<void>;
  /**
   * 先把多段输出一次录好，再按 `gapMs` 的间隔逐段喂给镜像（像 Host 帧按节奏到达）：节奏只取决于浏览器里的
   * 定时器，不受每次往返 Node 的耗时影响（节流、播报这类按时间判断的测试用）。
   */
  play(texts: readonly string[], gapMs: number): Promise<void>;
  /** 像 PTY 改尺寸：差分器改网格，尺寸帧到了视图跟着 resize。 */
  resize(cols: number, rows: number): Promise<void>;
  cleanup(): void;
}

function decodeBase64(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export async function mountForTest(
  options: Partial<Omit<TerminalViewOptions, "model" | "renderer">> & {
    model?: ExternalTerminalModel;
    renderer?: RecordingRenderer;
    /** 挂视图之前就写进终端的输出（挂上时已有的内容）。 */
    initial?: string;
    /**
     * 接上终端 Host 的选区手势与回看搜索（SIGO-192）：交给同一个会话差分器那份 VT（与桌面 Host 同一套 libghostty-vt），
     * 行号经镜像在视图行号与 Host 序号之间换算（与工作台一致）。
     */
    withHost?: boolean;
  } = {},
): Promise<Mounted> {
  const { model, renderer: given, initial = "", withHost = false, ...rest } = options;
  const cols = rest.cols ?? 20;
  const rows = rest.rows ?? 5;
  const session = `view-${crypto.randomUUID()}`;
  const mirror = model ? undefined : new ScreenMirror(cols, rows);
  const host = document.createElement("div");
  document.body.append(host);
  const renderer = given ?? new RecordingRenderer();
  let view: TerminalView | undefined;

  const apply = (result: VtFrames) => {
    if (result.kind === "unavailable") throw new Error(`没有终端 Host 原生模块：${result.reason}`);
    if (!mirror || !view) return;
    let snapshot: "snapshot" | undefined;
    for (const base64 of result.frames) {
      const frame = decodeHostFrame(decodeBase64(base64));
      mirror.apply(frame);
      if (frame.kind === "size") view.resize(frame.cols, frame.rows);
      if (frame.kind === "snapshot") snapshot = "snapshot";
    }
    view.refresh(snapshot);
  };

  // 先建差分器拿首帧（尺寸 + 整屏快照），镜像有了网格再挂视图。
  const first = mirror ? await commands.vtFrames(session, initial, cols, rows) : undefined;
  if (first?.kind === "unavailable") throw new Error(`没有终端 Host 原生模块：${first.reason}`);
  if (mirror && first)
    for (const base64 of first.frames) mirror.apply(decodeHostFrame(decodeBase64(base64)));
  const toView = (range: TerminalRange): TerminalRange =>
    mirror
      ? {
          start: { row: mirror.rowOfSequence(range.start.row), col: range.start.col },
          end: { row: mirror.rowOfSequence(range.end.row), col: range.end.col },
          rectangle: range.rectangle,
        }
      : range;
  const terminalHost: TerminalViewHost | undefined =
    withHost && mirror
      ? {
          async select(gesture) {
            const outcome = await commands.vtSelect(session, {
              ...gesture,
              row: mirror.sequenceOfRow(gesture.row),
            });
            return (
              outcome && {
                ...outcome,
                selection: outcome.selection && toView(outcome.selection),
              }
            );
          },
          async search(query, options) {
            const outcome = await commands.vtSearch(session, query, options?.caseSensitive);
            return outcome && { total: outcome.total, matches: outcome.matches.map(toView) };
          },
        }
      : undefined;
  view = mountTerminalView(host, {
    cols,
    rows,
    appearance: { fontFamily: "monospace", fontSize: 16, theme: TEST_THEME },
    ...rest,
    model: model ?? (mirror as ScreenMirror),
    renderer,
    ...(terminalHost && { host: terminalHost }),
  });
  const mounted = view;
  const inputs: TerminalInput[] = [];
  const rawInputs: TerminalInput[] = [];
  mounted.on("input", (input) => {
    rawInputs.push(input);
    if (input.key?.action !== "release") inputs.push({ kind: input.kind, data: input.data });
  });
  return {
    host,
    view: mounted,
    renderer,
    inputs,
    rawInputs,
    encodeKeys: () =>
      commands.vtEncodeKeys(
        session,
        rawInputs.flatMap(({ key }) => (key ? [key] : [])),
      ),
    expectModeSnapshot() {
      if (!mirror) throw new Error("自带镜像替身时不能等待快照");
      mirror.invalidateScreenModes();
      mounted.refresh();
    },
    async write(text) {
      if (!mirror) throw new Error("自带镜像替身时不能写 VT");
      apply(await commands.vtFrames(session, text, cols, rows));
    },
    async play(texts, gapMs) {
      if (!mirror) throw new Error("自带镜像替身时不能写 VT");
      const batches = await commands.vtFramesBatch(session, texts, cols, rows);
      for (const [index, batch] of batches.entries()) {
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
        apply(batch);
      }
    },
    async resize(nextCols, nextRows) {
      if (!mirror) throw new Error("自带镜像替身时不能改尺寸");
      apply(await commands.vtResize(session, nextCols, nextRows));
    },
    cleanup() {
      mounted.dispose();
      host.remove();
      if (mirror) void commands.vtClose(session);
    },
  };
}

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}
