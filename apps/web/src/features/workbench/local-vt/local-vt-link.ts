// 终端的显示路径（ADR-0028，SIGO-285 起；SIGO-295 起唯一）：本机电脑与经中继的远程电脑都走这里。
// - 数据通道 worker 直接持有 WebSocket，core 的原始字节进解析 worker 里的 wasm 版 libghostty-vt，主线程不经手；
// - 渲染器直接读解析 worker 写的屏幕 SAB（帧号一变 Worker 自己画）；
// - 输入层在主线程：按键用主线程的 libghostty 编码器、按 SAB 里此刻的模式编码，编码后直接写进数据通道；
// - 接管按 ADR-0016 修订（SIGO-291）：后台挂着不算获得注意，窗格变为可见（`viewer.localVt.visibilityChanged(true)`、
//   挂上时可见、窗口回到前台）才发一条「接管 + RESIZE」，不等回执；本地画面在通道 worker 里当场按窗格尺寸 reflow，
//   之后的输入排到这次接管确认（新代次）之后。窗格尺寸变化、别处接手都不算获得注意，两端不来回抢尺寸。
// - 预定尺寸（SIGO-299，ADR-0016 2026-12-03 修订）：本机电脑后台挂着的终端在窗口几何稳定后由舞台按布局预定 PTY
//   尺寸（后台挂载的接管：租约挂起、不收输入），程序在看不见的地方重画；别的设备持有的不动。点开时尺寸仍不一致
//   （别的客户端收回过）由舞台的 prepare 兜底：保留旧画面，等程序按新尺寸重画完再切过去。
// - 回看历史按页从解析 worker 读（ScreenModel），搜索交给解析 worker 里的 libghostty（local-search.ts，SIGO-287）。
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
import { exposeTerminalScreenHooks } from "../terminal-test-hooks.ts";
import type { AttachTerminalViewport } from "../terminal-viewport.ts";
import {
  localChannel,
  LocalQueryFailed,
  type LocalChannel,
  type LocalHistory,
  type LocalMount,
  type LocalMountEvent,
  type RecordLinkSource,
} from "./local-channel.ts";
import { localSearchHost } from "./local-search.ts";
import { remoteMountKey, type RemoteMountPolicy } from "./remote-mounts.ts";
import { ScreenModel } from "./screen-model.ts";

export interface LocalVtPorts {
  /** 主区的单画布舞台（SIGO-286）：窗格位置与行列由它的布局引擎给。单个终端页没有。 */
  readonly stage?: CanvasStage | undefined;
  readonly viewer: ViewerConnection;
  readonly signal: AbortSignal;
  readonly reference: TerminalReference;
  readonly viewport: () => HTMLDivElement | null;
  readonly host: () => HTMLDivElement | null;
  readonly fontSize: () => number;
  readonly attachViewport: AttachTerminalViewport;
  readonly setGrid: (grid: TerminalGrid | undefined) => void;
  readonly setStatus: (status: ViewStatus) => void;
  readonly setError: Dispatch<SetStateAction<string>>;
  readonly setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  readonly reportViewers: (viewers: readonly ControlHolder[]) => void;
  readonly expireHidden: () => void;
  /**
   * 经中继的远程电脑（SIGO-293）：数据流按挂载策略挂卸（当前 Space 全挂、最近访问 8 个、每台电脑 2 MB/s），
   * 断线自动重挂、撤权清画面；没有时是本机电脑（常挂）。
   */
  readonly remote?: RemoteVtPorts | undefined;
}

export interface RemoteVtPorts {
  readonly policy: RemoteMountPolicy;
  /** 这台电脑的传输材料（每次开通道调用一次）。 */
  readonly link: RecordLinkSource;
}

/** 传统模式下的编辑键（kitty 键盘协议没开时，Option/Ctrl 组合的编辑动作写这组字节）。 */
const LEGACY_EDIT_BYTES = {
  "word-left": "\x1bb",
  "word-right": "\x1bf",
  "delete-word": "\x17",
  "line-start": "\x01",
  "line-end": "\x05",
  "delete-line": "\x15",
} as const;

const encoder = new TextEncoder();

/** 重新获得注意时最多等提示条撤掉这么多帧，之后照常接管。 */
const BANNER_WAIT_FRAMES = 6;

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
  const { viewer, signal, remote } = ports;
  /** 挂载策略里这个终端的键。 */
  const address = remoteMountKey(ports.reference.coreId, ports.reference.address);
  exposeTerminalScreenHooks();
  const channel = await localChannel();
  if (signal.aborted) return () => renderer.dispose();
  if (remote) routeRemote(channel, ports.reference.environmentId, remote.link);
  let model: ScreenModel | undefined;
  /** core 回报的 PTY 尺寸（标题栏行列）。 */
  let grid: TerminalGrid | undefined;
  /** 本地画面的网格（通道 worker 定：接管或改尺寸时本地先定，别人持有时跟 PTY）。 */
  let drawn: TerminalGrid | undefined;
  /** 获得注意时还接不了管（视图没挂、视口没排好版）：等排好版（尺寸变化、布局引擎给行列）再接。 */
  let attending = false;
  /** 舞台就地把窗格换到了前台（`onPresented`），React 的可见性还没跟上。 */
  let presented = false;
  /** 被接走时挂了提示条（本端之前持有）：重新获得注意时先撤掉提示条，再按撤掉后的窗格尺寸接管。 */
  let bannered = false;
  /** 等提示条撤掉、窗格重新排版的那一帧。 */
  let unbanner: number | undefined;
  let owner: "none" | "self" | "other" = "none";
  let takingId: number | undefined;
  /** 本机最近确实拿到过输入权（别处接手时才挂提示条）。 */
  let held = false;
  /** 等回执的预定尺寸（后台挂载的接管，SIGO-299）。 */
  let presizeId: number | undefined;
  let settlePresize: (() => void) | undefined;
  /** 预定尺寸拿到了本端挂起的租约：之后几何再变照改尺寸（Companion 只认挂起的本端租约）。 */
  let presized = false;
  /** 点击兜底：等程序按新尺寸重画完（通道 worker 回 `redrawn`）。 */
  const redraws = new Set<() => void>();
  const cancelRedraws = () => {
    for (const settle of redraws) settle();
    redraws.clear();
  };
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
  /** 此刻的数据流挂载；远程电脑按挂载策略卸下、断线后重挂期间没有。 */
  let mount: LocalMount | undefined;
  /** 重挂后新挂载的屏幕：第一屏收齐（ready）前先不换上，主区保留旧画面（SIGO-293）。 */
  let heldScreen: SharedArrayBuffer | undefined;
  /** 这次挂载的第一屏已收齐（ready 可能早于视图挂上）。 */
  let firstScreen = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = RETRY_MIN_MS;
  let released = false;
  /** 用户点了它、正等第一屏（SIGO-293）：已按窗格尺寸接管，PTY 跟上且重画收齐才算就绪。 */
  let preparing = false;
  const lease = remote?.policy.lease(
    address,
    (mounted) => {
      if (mounted) attach();
      else detach();
    },
    prepare,
  );

  /**
   * 等第一屏期间就按窗格尺寸接管（用户点了它就是获得注意）：程序收到 SIGWINCH 的重画在切过去之前画完，
   * 切过去那一帧就是新尺寸的完整画面，不再先 reflow、再等重画。
   */
  function prepare() {
    preparing = true;
    const target = laidOut;
    if (!mount || !target) return;
    if (owner === "self") {
      if (grid?.cols !== target.cols || grid.rows !== target.rows) {
        requested = target;
        mount.resize(target.cols, target.rows);
      }
    } else if (takingId === undefined) {
      // 用户点了它就是获得注意：先报可见（后台挂载的接管只预定尺寸，SIGO-299）。
      mount.setVisible(true);
      takingId = mount.take(target.cols, target.rows);
    }
  }

  /** 第一屏到了且（准备中时）PTY 已是窗格尺寸：告诉挂载策略可以切过去了。 */
  function reportReady() {
    if (!firstScreen || !viewer.terminal) return;
    const target = laidOut;
    if (preparing && target && (grid?.cols !== target.cols || grid.rows !== target.rows)) return;
    preparing = false;
    remote?.policy.screenReady(address, true);
  }

  function attach() {
    if (mount || signal.aborted) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    firstScreen = false;
    const attached: LocalMount = channel.mount(ports.reference, drawing(), (event) => {
      if (mount === attached) onEvent(event);
    });
    mount = attached;
  }

  /** 卸下数据流（远程电脑按策略卸下或断线）：画面留着最后一帧，接管状态清掉。 */
  function detach() {
    const current = mount;
    mount = undefined;
    heldScreen = undefined;
    takingId = undefined;
    owner = "none";
    preparing = false;
    presizeId = undefined;
    settlePresize?.();
    cancelRedraws();
    remote?.policy.screenReady(address, false);
    current?.dispose();
  }

  /** 远程电脑断线（不是撤权）：留着旧画面，按退避重挂；重挂后第一屏到了才换上最新画面。 */
  function reconnectLater() {
    detach();
    if (signal.aborted || retryTimer !== undefined) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (lease?.mounted) attach();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  }

  /** 撤权：立即结束并清掉画面（不留这台电脑的终端内容）。 */
  function clearScreen() {
    detach();
    leaveStage?.();
    leaveStage = undefined;
    cancelAnimationFrame(frame);
    viewer.terminal?.dispose();
    delete viewer.terminal;
    model = undefined;
    if (!released) {
      released = true;
      renderer.dispose();
    }
  }

  function showScreen(buffer: SharedArrayBuffer) {
    if (model) model.replace(buffer);
    else model = new ScreenModel(buffer, (start, count) => history(start, count));
    renderer.attachScreen(buffer);
  }

  function history(start: number, count: number) {
    if (!mount) return Promise.reject(new LocalQueryFailed());
    return mount.history(start, count);
  }

  function onEvent(event: LocalMountEvent) {
    if (signal.aborted) return;
    switch (event.t) {
      case "screen":
        // 远程终端重挂（断线恢复、策略挂回）：已有画面时先留着旧的，第一屏收齐再换（不闪空白、不出半截画面）。
        if (remote && model && viewer.terminal) heldScreen = event.buffer;
        else showScreen(event.buffer);
        mountWhenReady();
        return;
      case "ready":
        retryDelay = RETRY_MIN_MS;
        firstScreen = true;
        if (heldScreen) {
          showScreen(heldScreen);
          heldScreen = undefined;
          viewer.terminal?.refresh();
        }
        reportReady();
        return;
      case "redrawn":
        cancelRedraws();
        return;
      case "traffic":
        lease?.traffic(event.bytes);
        return;
      case "size":
        grid = { cols: event.cols, rows: event.rows };
        ports.setGrid(grid);
        return;
      case "grid":
        drawn = { cols: event.cols, rows: event.rows };
        viewer.terminal?.resize(event.cols, event.rows);
        mountWhenReady();
        return;
      case "control": {
        owner = event.owner;
        if (event.takeId !== 0 && event.takeId === presizeId) {
          presizeId = undefined;
          settlePresize?.();
          if (event.take === "taken") presized = true;
          // 没预定成（别的设备持有）：尺寸不会跟上，点击兜底不再等。
          else if (takingId === undefined) cancelRedraws();
          // 等回执期间被点开：补上获得注意的接管。
          if (viewer.visible || presented) claim(true);
        }
        if (event.takeId !== 0 && event.takeId === takingId) {
          takingId = undefined;
          if (event.take === "conflict" || event.take === "unavailable") {
            cancelRedraws();
            ports.setError("输入权刚被别的设备占用了，请再输入一次。");
            // 等第一屏时的接管没成：不再等新尺寸，按现有画面就绪。
            if (preparing) {
              preparing = false;
              reportReady();
            }
          }
        }
        if (owner === "self") {
          held = true;
          presized = false;
          bannered = false;
          ports.setNotice(undefined);
          if (laidOut) followLayout(laidOut);
        } else if (owner === "other") {
          ports.setNotice({ holder: event.holder, banner: held });
          bannered = held;
          held = false;
          presized = false;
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
        cancelRedraws();
        // 远程电脑上挂载数到上限、或被别处卸下：留着画面，稍后按策略重挂。
        if (remote && (event.reason === "limit" || event.reason === "unmounted")) {
          reconnectLater();
          return;
        }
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
        if (remote && event.reason === "access_revoked") {
          // 撤权立即结束整条通道并清掉画面（ADR-0028）。
          clearScreen();
          ports.setStatus("closed");
          viewer.disconnect();
          return;
        }
        if (remote) {
          // 断线、Companion 重启、换 core：自动恢复，重挂后重新显示最新画面。
          reconnectLater();
          return;
        }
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
        onPresented,
        // 远程电脑按挂载策略挂卸、点击时等第一屏（SIGO-293），不预定尺寸。
        ...(!remote && { presize, prepare: prepareRedraw }),
      });
    follow();
    // 挂上前就被点了（等第一屏）：布局引擎给出行列时（followLayout）补上接管。
    reportReady();
    // 窗格挂上时可见（打开终端、切到这个标签）就是获得注意；后台挂着的不算（claim 看可见性）。
    claim(true);
  }

  function ownsInput() {
    return owner === "self" && takingId === undefined;
  }

  /** 本端定网格：持有输入权，或接管已发出（画面已按窗格尺寸本地 reflow）。 */
  function ownsGrid() {
    return owner === "self" || takingId !== undefined;
  }

  /**
   * 舞台就地切场景（SIGO-290）：窗格换到前台就是获得注意。在点击的同一任务里按布局引擎给的行列接管（本地画面
   * 当场 reflow，不等 PTY），并把视口同步排好、定位到最新：从没显示过的终端（PTY 还是别的尺寸）这一帧就从原点
   * 画出旧画面，不露出大网格底部的空行，也不闪「完整画面」；程序随后收到 SIGWINCH 自行重画。
   */
  function onPresented(shown: boolean) {
    presented = shown;
    if (!shown) {
      attending = false;
      return;
    }
    mount?.setVisible(true);
    viewer.terminal?.setVisible(true);
    claim(true);
    detachViewport?.reveal();
  }

  /**
   * 布局引擎给出窗格行列（单画布，每次重排）：本机持有输入权时 PTY 当场跟着窗格尺寸。后台标签的终端不跟每次
   * 重排，几何稳定后由舞台预定（presize，SIGO-299）；别人持有时不动，等获得注意再接管。
   */
  function followLayout(next: TerminalGrid) {
    const first = laidOut === undefined;
    laidOut = next;
    if (first && preparing) prepare();
    if (attending) claim(true);
    if (!ownsInput()) return;
    if (grid?.cols === next.cols && grid.rows === next.rows) {
      requested = undefined;
      return;
    }
    if (requested?.cols === next.cols && requested.rows === next.rows) return;
    requested = next;
    mount?.resize(next.cols, next.rows);
  }

  /**
   * 几何稳定后预定后台终端的 PTY 尺寸（SIGO-299，舞台按当前标签、当前 Space、其余的先后调）：本机持有过的（租约
   * 挂起）直接改尺寸；没人持有的发后台挂载的接管（Companion 建挂起的租约并 resize，不算获得注意）。前台的按注意
   * 接管；别的设备持有的不抢（用户故事 31）；PTY 已是这个尺寸的不发。返回 Promise 时等回执。
   */
  function presize(target: TerminalGrid): Promise<void> | undefined {
    if (!mount || viewer.visible || presented || owner !== "none") return undefined;
    if (takingId !== undefined || presizeId !== undefined) return undefined;
    if (grid?.cols === target.cols && grid.rows === target.rows) return undefined;
    if (held || presized) {
      requested = target;
      mount.resize(target.cols, target.rows);
      return undefined;
    }
    presizeId = mount.presize(target.cols, target.rows);
    return new Promise((resolve) => {
      settlePresize = () => {
        settlePresize = undefined;
        resolve();
      };
    });
  }

  /**
   * 点开前的兜底（SIGO-299）：尺寸仍不一致（别的客户端收回过、刚挂上未及预定、别的设备持有）时按布局改尺寸，
   * 等程序按新尺寸重画完（PTY 到了目标尺寸后 core 转来的输出停顿 32 ms，通道 worker 判断）；上限由调用方给，
   * 到时照常切过去（本地 reflow）。
   */
  function prepareRedraw(signal: AbortSignal): Promise<void> | undefined {
    const target = laidOut;
    if (!mount || !target || !viewer.terminal) return undefined;
    if (grid?.cols === target.cols && grid.rows === target.rows && presizeId === undefined)
      return undefined;
    if (owner === "other") {
      // 别的设备持有：用户点了它就是获得注意（ADR-0016），先报可见再接管；回执前画面在后台按新尺寸重画。
      if (takingId === undefined) {
        mount.setVisible(true);
        takingId = mount.take(target.cols, target.rows);
        const attached = mount;
        signal.addEventListener(
          "abort",
          () => {
            // 又点了别处、没切过来：撤回可见，租约随之挂起。
            if (!viewer.visible && !presented && mount === attached) attached.setVisible(false);
          },
          { once: true },
        );
      }
    } else if (presizeId === undefined) void presize(target);
    mount.redraw(target.cols, target.rows);
    return new Promise<void>((resolve) => {
      const settle = () => {
        redraws.delete(settle);
        resolve();
      };
      redraws.add(settle);
      signal.addEventListener("abort", settle, { once: true });
    });
  }

  /**
   * 按本端尺寸接管（ADR-0016）：窗格可见、页面有注意力、画面已出来；不等回执。
   */
  function claim(force = false) {
    const container = ports.viewport();
    const view = viewer.terminal;
    const attended =
      (viewer.visible || presented) && !ports.host()?.closest("[hidden]") && hasAttention();
    if (!attended) {
      attending = false;
      return;
    }
    if (takingId !== undefined) return;
    if (unbanner !== undefined) {
      // 正等提示条撤掉：这期间的尺寸变化不按旧高度接管。
      if (force) attending = true;
      return;
    }
    if (force && owner === "other" && bannered) {
      dropBanner();
      return;
    }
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
        mount?.resize(target.cols, target.rows);
      }
      return;
    }
    // 别人持有或无人持有：只在获得注意时接管；后台挂着、窗格尺寸变化、别处接手都不算（ADR-0016）。
    if (force && mount) takingId = mount.take(target.cols, target.rows);
  }

  /**
   * 被接走的一端重新获得注意（SIGO-291 遗留）：提示条还挂着时窗格偏矮，按它接管、回执后提示条撤掉再改一次尺寸，
   * 程序会收到两次 SIGWINCH。这里先撤提示条，等它从页面上撤掉（最多几帧）、按撤掉后的窗格重排，再接管一次到位。
   */
  function dropBanner() {
    bannered = false;
    attending = true;
    ports.setNotice(undefined);
    let frames = 0;
    const settle = () => {
      frames += 1;
      // 提示条在窗格卡片里、终端视图外面：按窗格（单终端页按终端视图）找。
      const viewport = ports.viewport();
      const pane = viewport?.closest("[data-layout-pane]") ?? viewport?.closest(".terminal-view");
      if (pane?.querySelector('[data-slot="pane-takeover"]') && frames < BANNER_WAIT_FRAMES) {
        unbanner = requestAnimationFrame(settle);
        return;
      }
      unbanner = undefined;
      // 舞台重排给出新行列（followLayout 在 attending 时接管）；没有舞台的单终端页按视口量。
      ports.stage?.relayout();
      if (attending) claim(true);
    };
    unbanner = requestAnimationFrame(settle);
  }

  /** 没有输入权时先接管（接管 + RESIZE 一条记录）；之后的输入与图片在通道 worker 里排到回执之后。 */
  function takeForInput() {
    if (ownsInput() || takingId !== undefined || !mount) return;
    const container = ports.viewport();
    const view = viewer.terminal;
    const target = laidOut ?? (container && view ? preferredGrid(container, view) : drawn);
    if (target) takingId = mount.take(target.cols, target.rows);
  }

  function write(bytes: Uint8Array) {
    if (!bytes.byteLength || !mount) return;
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
    const target = mount;
    if (!target) return terminalImagePasteResult("rejected");
    takeForInput();
    const pasteId = target.pasteImage(type.data, bracketed, data);
    const result = await new Promise<PasteResult>((resolve) => {
      pastes.set(pasteId, resolve);
      signal.addEventListener(
        "abort",
        () => {
          if (pastes.has(pasteId)) target.cancelPaste(pasteId);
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
      if (bytes.byteLength) mount?.input(bytes);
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
      host: localSearchHost(
        {
          search: (needle, options) =>
            mount ? mount.search(needle, options) : Promise.reject(new LocalQueryFailed()),
        },
        () => model,
      ),
    });
    viewer.look = look;
    container?.style.setProperty("--surface-terminal", theme.background ?? "");
    const surface = cardSurface(container);
    if (surface) {
      view.setSurface(surface);
      container?.style.setProperty("--surface-terminal", surface);
    }
    detachViewport = ports.attachViewport(view, screen, ownsGrid);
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
      if (!visible) presented = false;
      lease?.setVisible(visible);
      mount?.setVisible(drawing());
      // 窗格变为可见就是获得注意：按本窗格尺寸接管（不等回执）。藏起来时撤掉还没兑现的那次。
      if (visible) claim(true);
      else attending = false;
    },
    canRedraw: () => viewer.visible && ownsInput() && !!grid,
    redraw() {
      const current = grid;
      if (!viewer.visible || !ownsInput() || !current || !mount) return false;
      // 尺寸不变时内核不发 SIGWINCH：行数临时减一，稍后改回，程序两次读到尺寸变化后整屏重画。
      const shrunk = {
        cols: current.cols,
        rows: current.rows > 1 ? current.rows - 1 : current.rows + 1,
      };
      requested = shrunk;
      mount.resize(shrunk.cols, shrunk.rows);
      setTimeout(() => {
        // 等待期间窗格改了目标尺寸（已按新尺寸发过）或连接结束，就不再改回。
        if (signal.aborted || requested !== shrunk || !mount) return;
        requested = current;
        mount.resize(current.cols, current.rows);
      }, REDRAW_RESTORE_MS);
      return true;
    },
    async oldestLines(count) {
      if (!model) return undefined;
      model.catchUp();
      if (model.isAlternateScreen()) return undefined;
      const screen = model.screenText();
      const scrollback = model.getScrollbackLength();
      if (scrollback === 0)
        return { lines: screen.slice(0, count), scrollback, rows: screen.length };
      const page = await history(0, Math.min(count, scrollback));
      return { lines: historyText(page), scrollback: page.scrollback, rows: screen.length };
    },
  };
  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(frame);
      if (unbanner !== undefined) cancelAnimationFrame(unbanner);
      leaveStage?.();
      resizeObserver.disconnect();
      window.removeEventListener("focus", onAttention);
      document.removeEventListener("visibilitychange", onVisibility);
      detachViewport?.dispose();
      settlePastes();
      cancelRedraws();
      clearTimeout(retryTimer);
      detach();
      lease?.release();
      delete viewer.localVt;
    },
    { once: true },
  );
  // 本机电脑常挂；远程电脑按挂载策略（正在看的、当前 Space、最近访问）。
  if (!lease || lease.mounted || drawing()) attach();
  return () => {
    if (released) return;
    released = true;
    renderer.dispose();
  };
}

/** 重绘时缩小的尺寸留多久再改回：程序要先读到缩小后的尺寸。 */
const REDRAW_RESTORE_MS = 100;

/** 断线后重挂的退避。 */
const RETRY_MIN_MS = 500;
const RETRY_MAX_MS = 8000;

/** 登记远程电脑的传输来源（每台电脑一次）。 */
const routedComputers = new WeakMap<LocalChannel, Set<string>>();
function routeRemote(channel: LocalChannel, environmentId: string, link: RecordLinkSource) {
  let routed = routedComputers.get(channel);
  if (!routed) {
    routed = new Set();
    routedComputers.set(channel, routed);
  }
  if (routed.has(environmentId)) return;
  routed.add(environmentId);
  channel.route(environmentId, link);
}
