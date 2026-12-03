// 接缝 A 测试夹具：只经公开接口挂载视图。终端状态是本地呈现路径的屏幕模型：测试写的 VT 文本由同一线程里的
// wasm libghostty-vt 解析并发布到屏幕 SAB（../test-terminal），视图读它；画面交给记录用的渲染器替身，断言读它收到的
// 外观与交互图层。
import { mountTerminalView } from "../index.ts";
import type {
  ExternalRendererLook,
  ExternalRendererOverlay,
  ExternalTerminalModel,
  ExternalTerminalRenderer,
  TerminalInput,
  TerminalLegacyEdit,
  TerminalView,
  TerminalViewOptions,
} from "../index.ts";
import type { TerminalViewHost } from "../index.ts";
import { VtTestTerminal } from "../test-terminal/index.ts";
import { loadVt } from "./vt.ts";

/** 传统模式下编辑绑定发出的字节（readline / zle 的默认绑定）。 */
const LEGACY_EDIT_BYTES: Record<TerminalLegacyEdit, string> = {
  "word-left": "\x1bb",
  "word-right": "\x1bf",
  "delete-word": "\x17",
  "line-start": "\x01",
  "line-end": "\x05",
  "delete-line": "\x15",
};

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
  /** 把记录下来的语义键按终端此刻的模式编码（与工作台同一个 libghostty-vt 按键编码器）。 */
  encodeKeys(): Promise<string[]>;
  /** 测试先撤下旧模式，直到调用方交付新快照（`resize`）。 */
  expectModeSnapshot(): void;
  /** 写一段 VT 输出：解析、发布到屏幕 SAB 并 refresh（与工作台收到新帧一样）。自带模型时不可用。 */
  write(text: string): Promise<void>;
  /** 多段输出按 `gapMs` 的间隔逐段写入（节流、播报这类按时间判断的测试用）。 */
  play(texts: readonly string[], gapMs: number): Promise<void>;
  /** 像 PTY 改尺寸：终端改网格并整屏发布，视图跟着 resize。 */
  resize(cols: number, rows: number): Promise<void>;
  cleanup(): void;
}

export async function mountForTest(
  options: Partial<Omit<TerminalViewOptions, "model" | "renderer">> & {
    model?: ExternalTerminalModel;
    renderer?: RecordingRenderer;
    /** 挂视图之前就写进终端的输出（挂上时已有的内容）。 */
    initial?: string;
    /** 接上回看搜索（libghostty-vt 的 search，与工作台本地呈现路径一致）。 */
    withSearch?: boolean;
  } = {},
): Promise<Mounted> {
  const { model, renderer: given, initial = "", withSearch = false, ...rest } = options;
  const cols = rest.cols ?? 20;
  const rows = rest.rows ?? 5;
  const vt = await loadVt();
  const terminal = model ? undefined : new VtTestTerminal(vt.runtime, cols, rows);
  if (terminal && initial) terminal.write(initial);
  const host = document.createElement("div");
  document.body.append(host);
  const renderer = given ?? new RecordingRenderer();
  const searchHost: TerminalViewHost | undefined =
    withSearch && terminal
      ? {
          search: async (query, searchOptions) =>
            query ? terminal.search(query, searchOptions?.caseSensitive) : null,
        }
      : undefined;
  const view = mountTerminalView(host, {
    cols,
    rows,
    appearance: { fontFamily: "monospace", fontSize: 16, theme: TEST_THEME },
    ...rest,
    model: model ?? (terminal as VtTestTerminal).model,
    renderer,
    ...(searchHost && { host: searchHost }),
  });
  const inputs: TerminalInput[] = [];
  const rawInputs: TerminalInput[] = [];
  view.on("input", (input) => {
    rawInputs.push(input);
    if (input.key?.action !== "release") inputs.push({ kind: input.kind, data: input.data });
  });
  const own = () => {
    if (!terminal) throw new Error("自带模型替身时不能写 VT");
    return terminal;
  };
  const decoder = new TextDecoder();
  return {
    host,
    view,
    renderer,
    inputs,
    rawInputs,
    async encodeKeys() {
      const modes = own().model.keyModes();
      // 同工作台本地呈现路径：传统模式下按下 / 连发的编辑绑定直接发对应的控制字节，其余交给按键编码器。
      return rawInputs.flatMap(({ key }) => {
        if (!key) return [];
        if (key.legacyEdit && modes.kittyFlags === 0 && key.action !== "release")
          return [LEGACY_EDIT_BYTES[key.legacyEdit]];
        return [decoder.decode(vt.encoders.keys.encode(key, modes))];
      });
    },
    expectModeSnapshot() {
      own().model.invalidateScreenModes();
      view.refresh();
    },
    async write(text) {
      own().write(text);
      view.refresh();
    },
    async play(texts, gapMs) {
      const target = own();
      for (const [index, text] of texts.entries()) {
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
        target.write(text);
        view.refresh();
      }
    },
    async resize(nextCols, nextRows) {
      own().resize(nextCols, nextRows);
      view.resize(nextCols, nextRows);
      view.refresh("snapshot");
    },
    cleanup() {
      view.dispose();
      host.remove();
      terminal?.free();
    },
  };
}

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}
