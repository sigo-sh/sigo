// 本地呈现路径（ADR-0028，SIGO-285 Tracer）：本机回环页面的一个窗格不经终端 Host。
// - 数据通道 worker 直接持有 WebSocket，core 的原始字节进解析 worker 里的 wasm 版 libghostty-vt，主线程不经手；
// - 渲染器直接读解析 worker 写的屏幕 SAB（帧号一变 Worker 自己画）；
// - 输入层在主线程：按键用主线程的 libghostty 编码器、按 SAB 里此刻的模式编码，编码后直接写进数据通道；
// - 接管按 ADR-0016 修订（SIGO-291）：后台挂着不算获得注意，窗格变为可见（`viewer.localVt.visibilityChanged(true)`、
//   挂上时可见、窗口回到前台）才发一条「接管 + RESIZE」，不等回执；本地画面在通道 worker 里当场按窗格尺寸 reflow，
//   之后的输入排到这次接管确认（新代次）之后。窗格尺寸变化、别处接手都不算获得注意，两端不来回抢尺寸。
// - 回看历史按页从解析 worker 读（ScreenModel），搜索交给解析 worker 里的 libghostty（local-search.ts，SIGO-287）。
// 过渡期只有本机回环页面（含 `pnpm dev` 的 Vite 页面）走这里；桌面与经中继的 Web 仍走 Host（terminal-host-link.ts）。
// SIGO-288：鼠标上报（主线程 libghostty mouse encoder，按 SAB 模式位）、OSC 8 超链接、modifyOtherKeys，
// 图片粘贴经数据通道交给 Companion 落盘再写路径（ADR-0027）。尚未接入：预测回显。
import type { TerminalRenderer } from "@sigo/terminal-renderer/client";
import { mountTerminalView, type TerminalInput, type TerminalView } from "@sigo/terminal-view";
import { CELL_WORDS, decodeExtras, EXTRA_WORDS, rowText } from "@sigo/terminal-vt/layout";
import { checkTerminalImageSize, terminalImagePasteResult } from "@sigo/terminals/client";
import {
  terminalImageTypeSchema,
  type ControlHolder,
  type PasteResult,
  type TerminalGrid,
  type TerminalReference,
} from "@sigo/terminals/contract";
import type { Dispatch, SetStateAction } from "react";

import { currentTerminalLook } from "../../settings/terminal-appearance.ts";
import type { CanvasStage } from "../canvas-stage.ts";
import { exposeTerminalScreenHooks } from "../host-terminal.ts";
import { registerScenePane } from "../scene-panes.ts";
import { isForwardedHostKey, terminalKeyPolicy } from "../shortcuts.ts";
import { terminalClipboardWrite } from "../terminal-clipboard.ts";
import {
  cardSurface,
  hasAttention,
  preferredGrid,
  type TakeoverNotice,
  type ViewerConnection,
  type ViewStatus,
} from "../terminal-session-types.ts";
import type { AttachTerminalViewport } from "../terminal-viewport.ts";
import {
  localChannel,
  type LocalHistory,
  type LocalMount,
  type LocalMountEvent,
} from "./local-channel.ts";
import { localSearchHost } from "./local-search.ts";
import { ScreenModel } from "./screen-model.ts";

export interface LocalVtPorts {
  /** 主区的单画布舞台（SIGO-286）：窗格位置与行列由它的布局引擎给。单个终端页没有。 */
  readonly stage?: CanvasStage | undefined;
  readonly viewer: ViewerConnection;
  /** 工作台场景交接要等这个窗格的绘制回执（ADR-0025 的发布闸门，SIGO-290 删除前仍在）。 */
  readonly reportDraws: boolean;
  readonly signal: AbortSignal;
  readonly reference: TerminalReference;
  readonly viewport: () => HTMLDivElement | null;
  readonly host: () => HTMLDivElement | null;
  readonly fontSize: () => number;
  readonly retainCanvas: () => boolean;
  readonly attachViewport: AttachTerminalViewport;
  readonly setGrid: (grid: TerminalGrid | undefined) => void;
  readonly setStatus: (status: ViewStatus) => void;
  readonly setError: Dispatch<SetStateAction<string>>;
  readonly setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  readonly reportViewers: (viewers: readonly ControlHolder[]) => void;
  readonly expireHidden: () => void;
}

/** 传统模式下的编辑键（与原 Host 的 LegacyEdit 同一组字节）。 */
const LEGACY_EDIT_BYTES = {
  "word-left": "\x1bb",
  "word-right": "\x1bf",
  "delete-word": "\x17",
  "line-start": "\x01",
  "line-end": "\x05",
  "delete-line": "\x15",
} as const;

const encoder = new TextEncoder();

/** 解析 worker 读回的一页历史 → 每行文字（去行尾空白）。 */
function historyText(page: LocalHistory): string[] {
  const lines: string[] = [];
  for (let row = 0; row < page.rows; row += 1)
    lines.push(
      rowText(
        page.cells,
        page.cols,
        decodeExtras(page.extras, row * EXTRA_WORDS),
        row * page.cols * CELL_WORDS,
      ),
    );
  return lines;
}

/** 开始观察：挂上数据通道，屏幕与尺寸都到了再挂视图。返回释放渲染器的回调。 */
export async function observeLocalVt(
  element: HTMLDivElement,
  renderer: TerminalRenderer,
  ports: LocalVtPorts,
): Promise<() => void> {
  const { viewer, signal } = ports;
  exposeTerminalScreenHooks();
  const channel = await localChannel();
  if (signal.aborted) return () => renderer.dispose();
  let model: ScreenModel | undefined;
  /** core 回报的 PTY 尺寸（标题栏行列）。 */
  let grid: TerminalGrid | undefined;
  /** 本地画面的网格（通道 worker 定：接管或改尺寸时本地先定，别人持有时跟 PTY）。 */
  let drawn: TerminalGrid | undefined;
  /** 获得注意时还接不了管（视图没挂、视口没排好版）：等排好版（尺寸变化、布局引擎给行列）再接。 */
  let attending = false;
  let owner: "none" | "self" | "other" = "none";
  let takingId: number | undefined;
  /** 本机最近确实拿到过输入权（别处接手时才挂提示条）。 */
  let held = false;
  let detachViewport: ReturnType<AttachTerminalViewport>;
  let frame = 0;
  /** 布局引擎上次给的行列（单画布）。 */
  let laidOut: TerminalGrid | undefined;
  /** 最近一次按布局请求的 PTY 尺寸：同一尺寸不重复发。 */
  let requested: TerminalGrid | undefined;
  let leaveStage: (() => void) | undefined;
  /** 等 Companion 回结果的图片粘贴。 */
  const pastes = new Map<number, (result: PasteResult) => void>();
  const settlePastes = () => {
    for (const settle of pastes.values()) settle("rejected");
    pastes.clear();
  };

  /** 前台可见或正在场景槽里准备：都要收画面、画画面。 */
  const drawing = () => viewer.visible || !!viewer.preparing;
  const mount: LocalMount = channel.mount(ports.reference, drawing(), onEvent);
  // 场景交接（过渡期仍在，ADR-0025）：视图画过当前 SAB 才算 live；网格不符时场景经 sizeForScene 让本窗格接管改尺寸，
  // 接管确认由 localVt.confirmed() 回答（代替 Host 的接管回执）。
  const viewport = ports.viewport();
  const scenePane =
    ports.reportDraws && viewport
      ? registerScenePane(viewport, viewer, renderer, () => viewer.terminal?.imageVersion)
      : undefined;
  if (scenePane) viewer.sceneFeed = scenePane;

  /** 视图按当前 SAB 刷新过一次（输入层、图片层就位）就算 live；可见性切换会把它清掉，下一帧补回。 */
  function updateLive() {
    const view = viewer.terminal;
    if (!scenePane || scenePane.live || !view || !drawing()) return;
    view.refresh("snapshot");
    if (view.imageVersion !== undefined) scenePane.live = true;
  }

  function onEvent(event: LocalMountEvent) {
    if (signal.aborted) return;
    switch (event.t) {
      case "screen":
        if (model) model.replace(event.buffer);
        else model = new ScreenModel(event.buffer, (start, count) => mount.history(start, count));
        renderer.attachScreen(event.buffer);
        mountWhenReady();
        return;
      case "size":
        grid = { cols: event.cols, rows: event.rows };
        ports.setGrid(grid);
        return;
      case "grid":
        drawn = { cols: event.cols, rows: event.rows };
        viewer.terminal?.resize(event.cols, event.rows);
        mountWhenReady();
        updateLive();
        return;
      case "control": {
        owner = event.owner;
        if (event.takeId !== 0 && event.takeId === takingId) {
          takingId = undefined;
          if (event.take === "conflict" || event.take === "unavailable")
            ports.setError("输入权刚被别的设备占用了，请再输入一次。");
        }
        if (owner === "self") {
          held = true;
          ports.setNotice(undefined);
          if (laidOut) followLayout(laidOut);
        } else if (owner === "other") {
          ports.setNotice({ holder: event.holder, banner: held });
          held = false;
        }
        if (viewer.visible) ports.reportViewers(event.viewers);
        return;
      }
      case "unsent":
        ports.setError("输入没有发出。");
        return;
      case "paste":
        pastes.get(event.pasteId)?.(event.result);
        pastes.delete(event.pasteId);
        return;
      case "clipboard": {
        const allowed = terminalClipboardWrite(event.text, {
          paneFocused: viewer.terminal?.hasFocus() ?? false,
          windowFocused: document.hasFocus(),
          visible: viewer.visible && !ports.host()?.closest("[hidden]"),
        });
        if (allowed !== undefined)
          // 写失败（浏览器不给权限）不打扰用户：程序那边本来就收不到回执。
          void navigator.clipboard?.writeText(allowed).catch(() => undefined);
        return;
      }
      case "unmounted":
        settlePastes();
        if (!viewer.visible) ports.expireHidden();
        ports.setStatus(
          event.reason === "terminal_unavailable" || event.reason === "terminal_ended"
            ? "unavailable"
            : "closed",
        );
        viewer.disconnect();
        return;
      case "end":
        settlePastes();
        if (!viewer.visible) ports.expireHidden();
        ports.setStatus("closed");
        viewer.disconnect();
        return;
    }
  }

  /** 画面一帧一帧跟着 SAB：帧号变了就让视图（输入层、读屏层、光标位置）刷新一次。画面本身由渲染 worker 画。 */
  function follow() {
    if (signal.aborted) return;
    if (model?.sync()) viewer.terminal?.refresh();
    updateLive();
    frame = requestAnimationFrame(follow);
  }

  function mountWhenReady() {
    if (viewer.terminal || !model || !drawn) return;
    const view = mountView(model, drawn);
    viewer.terminal = view;
    viewer.painted = true;
    ports.setStatus("viewing");
    const container = ports.viewport();
    if (ports.stage && container)
      leaveStage = ports.stage.registerPane({
        renderer,
        viewport: container,
        cell: () => view.cellSize,
        onGrid: followLayout,
      });
    follow();
    // 窗格挂上时可见（打开终端、切到这个标签）就是获得注意；后台挂着的不算（claim 看可见性）。
    claim(true);
    updateLive();
  }

  function ownsInput() {
    return owner === "self" && takingId === undefined;
  }

  /**
   * 布局引擎给出窗格行列（单画布，每次重排）：本机持有输入权时，标签在前台或后台都让 PTY 跟着窗格尺寸
   * （ADR-0016 修订：后台标签里本机持有的终端保持窗格尺寸，切回不用 resize）。别人持有时不动，等获得注意再接管。
   */
  function followLayout(next: TerminalGrid) {
    laidOut = next;
    if (attending) claim(true);
    // 标签转到后台时租约挂起（控制状态是没人可输入），但仍是本机持有的：尺寸照发（Companion 只认挂起的本端租约）。
    const heldInBackground = owner === "none" && held && !viewer.visible;
    if (!ownsInput() && !heldInBackground) return;
    if (grid?.cols === next.cols && grid.rows === next.rows) {
      requested = undefined;
      return;
    }
    if (requested?.cols === next.cols && requested.rows === next.rows) return;
    requested = next;
    mount.resize(next.cols, next.rows);
  }

  /**
   * 按本端尺寸接管（ADR-0016）：窗格可见、页面有注意力、画面已出来；不等回执。
   * `scene` 是用户选中的场景目标在准备槽里要求按尺寸接管：此时窗格还没显示，不看可见性。
   */
  function claim(force = false, scene = false) {
    const container = ports.viewport();
    const view = viewer.terminal;
    const attended =
      scene || (viewer.visible && !ports.host()?.closest("[hidden]") && hasAttention());
    if (!attended) {
      attending = false;
      return;
    }
    if (takingId !== undefined) return;
    const width = view?.cellSize.width;
    if (!container || !view || !width || container.clientWidth < 16 + 4 * width) {
      // 视图或视口还没就绪：这次获得注意留到排好版再接管。
      if (force) attending = true;
      return;
    }
    attending = false;
    const target = laidOut ?? preferredGrid(container, view);
    if (owner === "self") {
      // 已持有输入权：窗格变了（或重新获得注意）就按本端尺寸改 PTY（外部客户端可能改走过尺寸）。
      const differs = target.cols !== grid?.cols || target.rows !== grid.rows;
      const pending = requested?.cols === target.cols && requested.rows === target.rows;
      if (force || (differs && !pending)) {
        requested = target;
        mount.resize(target.cols, target.rows);
      }
      return;
    }
    // 别人持有或无人持有：只在获得注意时接管；后台挂着、窗格尺寸变化、别处接手都不算（ADR-0016）。
    if (force) takingId = mount.take(target.cols, target.rows);
  }

  /** 没有输入权时先接管（接管 + RESIZE 一条记录）；之后的输入与图片在通道 worker 里排到回执之后。 */
  function takeForInput() {
    if (ownsInput() || takingId !== undefined) return;
    const container = ports.viewport();
    const view = viewer.terminal;
    const target = laidOut ?? (container && view ? preferredGrid(container, view) : drawn);
    if (target) takingId = mount.take(target.cols, target.rows);
  }

  function write(bytes: Uint8Array) {
    if (!bytes.byteLength) return;
    takeForInput();
    mount.input(bytes);
  }

  /**
   * 图片粘贴（ADR-0027）：整张交给数据通道，Companion 落盘后按代次写路径。用户发起的粘贴算有意输入，
   * 没有输入权时与按键一样先接管。`signal` 中止（切换窗格、失焦、后续操作）时取消尚未提交的那次。
   */
  async function pasteImage(image: Blob, bracketed: boolean, signal: AbortSignal) {
    checkTerminalImageSize(image.size);
    const type = terminalImageTypeSchema.safeParse(image.type);
    if (!type.success) return terminalImagePasteResult("invalid");
    const data = new Uint8Array(await image.arrayBuffer());
    signal.throwIfAborted();
    takeForInput();
    const pasteId = mount.pasteImage(type.data, bracketed, data);
    const result = await new Promise<PasteResult>((resolve) => {
      pastes.set(pasteId, resolve);
      signal.addEventListener(
        "abort",
        () => {
          if (pastes.has(pasteId)) mount.cancelPaste(pasteId);
        },
        { once: true },
      );
    });
    return terminalImagePasteResult(result);
  }

  function onInput(input: TerminalInput) {
    const { kind, key, data, mouse } = input;
    // 窗格藏起来（切到别的标签）之后只放行松开：已送达的按下要在原终端收到一次松开。
    if (!model || (key?.action !== "release" && element.closest("[inert], [hidden]"))) return;
    // 指针派生的输入不算有意输入（GLOSSARY「接管」）：本机持有输入权才送，按程序此刻的上报模式编码。
    if (kind === "mouse") {
      if (!mouse || !ownsInput()) return;
      const bytes = channel.mouse.encode(mouse, model.mouseModes());
      if (bytes.byteLength) mount.input(bytes);
      return;
    }
    if (kind === "wheel" && !ownsInput()) return;
    // 后来的按键、文字、粘贴优先：尚未提交的图片粘贴取消（ADR-0027）。
    // 松开不算（粘贴快捷键的松开会跟在粘贴之后）。
    if ((kind === "key" && key?.action !== "release") || kind === "text" || kind === "paste")
      viewer.cancelClipboard?.();
    if (key) {
      // 没有输入权时，松开与连发都不是新的有意输入：不接管、不送（别处接管后旧按键的连发不抢回来）。
      // 本端接管还在等回执时照常排队：按下已排在回执之后，松开要跟上。
      if (key.action !== "press" && !ownsInput() && takingId === undefined) return;
      const modes = model.keyModes();
      const legacy =
        key.legacyEdit && modes.kittyFlags === 0 && key.action !== "release"
          ? LEGACY_EDIT_BYTES[key.legacyEdit]
          : undefined;
      write(legacy ? encoder.encode(legacy) : channel.keys.encode(key, modes));
      return;
    }
    if (kind === "paste" && input.pasteMode === undefined) {
      ports.setError("未能粘贴。终端模式正在同步，请稍后再试。");
      return;
    }
    // 粘贴（已按 DEC 2004 带好括号）与输入法确认的文字：UTF-8 原样写。
    write(encoder.encode(data));
  }

  function mountView(screen: ScreenModel, size: TerminalGrid): TerminalView {
    const container = ports.viewport();
    const { look, theme, fontFamily } = currentTerminalLook();
    const view = mountTerminalView(element, {
      ...size,
      appearance: { fontSize: ports.fontSize(), fontFamily, theme },
      label: "终端输入",
      inputTabIndex: -1,
      allowHostKey: isForwardedHostKey,
      ...terminalKeyPolicy,
      externalScroll: true,
      model: screen,
      renderer,
      host: localSearchHost(mount, () => model),
    });
    viewer.look = look;
    container?.style.setProperty("--surface-terminal", theme.background ?? "");
    const surface = cardSurface(container);
    if (surface) {
      view.setSurface(surface);
      container?.style.setProperty("--surface-terminal", surface);
    }
    detachViewport = ports.attachViewport(view, screen, ownsInput);
    view.setRetainCanvas(ports.retainCanvas());
    view.setVisible(drawing());
    view.on("input", onInput);
    // 焦点上报（DEC 1004）：程序开了才发，只在持有输入权时发。
    view.on("focus", (focused) => {
      if (ownsInput() && screen.getMode(1004)) write(encoder.encode(focused ? "\x1b[I" : "\x1b[O"));
    });
    return view;
  }

  // 尺寸跟窗格：持有输入权时窗格变了就改 PTY 尺寸；获得注意（窗口回到前台、窗格变可见）时接管。
  const resizeObserver = new ResizeObserver(() => {
    claim(attending);
    updateLive();
  });
  const container = ports.viewport();
  if (container) resizeObserver.observe(container);
  const onAttention = () => claim(true);
  const onVisibility = () => {
    if (document.visibilityState === "visible") claim(true);
  };
  window.addEventListener("focus", onAttention);
  document.addEventListener("visibilitychange", onVisibility);
  viewer.localVt = {
    pasteImage,
    visibilityChanged(visible) {
      mount.setVisible(drawing());
      // 窗格变为可见就是获得注意：按本窗格尺寸接管（不等回执）。藏起来时撤掉还没兑现的那次。
      if (visible) claim(true);
      else attending = false;
    },
    // 接管已发出（不等回执，ADR-0016 修订）或本机持有，且本地画面已按窗格尺寸 reflow。
    confirmed: () =>
      (ownsInput() || takingId !== undefined) &&
      drawn?.cols === viewer.terminal?.cols &&
      drawn?.rows === viewer.terminal?.rows,
    async oldestLines(count) {
      if (!model) return undefined;
      model.catchUp();
      if (model.isAlternateScreen()) return undefined;
      const screen = model.screenText();
      const scrollback = model.getScrollbackLength();
      if (scrollback === 0)
        return { lines: screen.slice(0, count), scrollback, rows: screen.length };
      const page = await mount.history(0, Math.min(count, scrollback));
      return { lines: historyText(page), scrollback: page.scrollback, rows: screen.length };
    },
  };
  viewer.sizeForScene = (request) => {
    if (request.aborted || signal.aborted) return;
    claim(true, true);
  };
  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(frame);
      leaveStage?.();
      resizeObserver.disconnect();
      window.removeEventListener("focus", onAttention);
      document.removeEventListener("visibilitychange", onVisibility);
      detachViewport?.dispose();
      settlePastes();
      mount.dispose();
      delete viewer.localVt;
    },
    { once: true },
  );
  return () => renderer.dispose();
}
