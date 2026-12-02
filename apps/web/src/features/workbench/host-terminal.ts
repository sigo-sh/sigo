import {
  ScreenMirror,
  type TerminalHostClientPort,
  type TerminalSubscription,
  type TerminalSubscriptionHandlers,
} from "@sigo/terminal-host/client";
import { readTerminalRendererText } from "@sigo/terminal-renderer/client";

import {
  subscribeAcrossHostPorts,
  type HostPortSource,
} from "../desktop/host-port-subscription.ts";
import { terminalHostReady, watchTerminalHost } from "../desktop/terminal-host.ts";
import { registerDevHudSection } from "../dev-hud/dev-hud-registry.ts";
import { scenePixelUsage, windowSceneResources } from "./scene-resources.ts";

// 终端 Host 查看路径（SIGO-179 起，ADR-0017）：桌面本机工作台上的终端画面由 Rust Host 直接从 core 取，
// 经 MessagePort 把屏幕差分送到渲染端的镜像，再交给渲染器；按键、粘贴、尺寸也经端口直达 Host（SIGO-180）。
// SIGO-183 起这是桌面唯一的路径：没有开关，Host 不可用时窗格报错，不回退到经主进程转发输出的旧链路。
// 控制事件（接管、在场）仍走 Companion 的流，但那条流不带终端输出（`output: false`），桌面主进程也只转发
// 这种流（apps/desktop/src/workbench-protocol.ts）。SIGO-189 起浏览器（本机回环）与经中继的电脑也走 Host：
// Companion 内嵌同一个 Host，端口换成远程 Host 通道（features/environment/screen-channel.ts），接管照样委托；
// 通道打不开（旧 Companion、Host 加载不了）时报「终端 Host 不可用」（SIGO-187 起没有带输出的流这条退路）。

/** 这一页 Host 路径的计数（开发面板与验收读）：累计流量与当前活动订阅分开记录。 */
interface HostTrafficCounts {
  subscriptions: number;
  activeSubscriptions: number;
  frames: number;
  frameBytes: number;
  historyFrames: number;
  historyBytes: number;
  mainOutputBytes: number;
  portInputs: number;
  portInputBytes: number;
}

/**
 * 一页一份的 Host 路径计数器：计数与「是否已挂到开发面板」都收在这里，不散落成模块级变量。
 * 只有 `hostRoute` 与下面几个记数函数会写它。
 */
class HostTrafficMeter {
  readonly counts: HostTrafficCounts = {
    subscriptions: 0,
    activeSubscriptions: 0,
    frames: 0,
    frameBytes: 0,
    historyFrames: 0,
    historyBytes: 0,
    mainOutputBytes: 0,
    portInputs: 0,
    portInputBytes: 0,
  };
  #registered = false;

  snapshot(): Readonly<HostTrafficCounts> {
    return { ...this.counts };
  }

  /** 第一次走上 Host 路径时挂开发埋点与开发面板一节；之后再调不重复挂。 */
  register(): void {
    if (this.#registered) return;
    this.#registered = true;
    exposeTestHooks();
    registerDevHudSection({
      id: "host-route",
      title: "Host 链路",
      order: 1,
      rows: () => {
        const counts = this.counts;
        return [
          { label: "订阅", value: String(counts.subscriptions) },
          { label: "差分帧", value: `${counts.frames} · ${formatBytes(counts.frameBytes)}` },
          {
            label: "历史帧",
            value: `${counts.historyFrames} · ${formatBytes(counts.historyBytes)}`,
          },
          // Host 路径上从 Companion（经桌面主进程）收到的终端输出；应恒为 0。
          { label: "经主进程的输出", value: formatBytes(counts.mainOutputBytes) },
          // SIGO-180：Host 路径上的按键、粘贴经端口直达 Host，不再每次一个 HTTP 请求。
          {
            label: "经端口的输入",
            value: `${counts.portInputs} · ${formatBytes(counts.portInputBytes)}`,
          },
        ];
      },
    });
  }
}

const hostTraffic = new HostTrafficMeter();

function formatBytes(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;
}

/**
 * 验收埋点 `window.sigoTerminalHost`：
 * - `traffic`（SIGO-183）常驻：验收与性能用例读计数，不必打开开发面板；只计数，不改行为。
 * - `screenText`（SIGO-187）只在开发服务器与测试构建（`VITE_SIGO_TEST_HOOKS=1`，`pnpm build:test`）里有：
 *   读某块终端画布上 Rust 渲染器画的文字（画布在 Worker 里，验收没法再拦 fillText）。正式构建里整段折叠掉，
 *   页面上的脚本读不到终端画面文字。
 */
function exposeTestHooks() {
  const testHooks = import.meta.env.DEV || import.meta.env.VITE_SIGO_TEST_HOOKS === "1";
  Object.defineProperty(window, "sigoTerminalHost", {
    value: {
      traffic: hostTerminalTraffic,
      ...(testHooks && {
        screenText: readTerminalRendererText,
        scenePixelUsage,
        windowSceneResources,
      }),
    },
    configurable: true,
  });
}

let screenHooksExposed = false;

/** 本地呈现路径（SIGO-285）也挂同一组验收埋点（`screenText` 读渲染器画上的文字），不登记 Host 计数面板。 */
export function exposeTerminalScreenHooks(): void {
  if (screenHooksExposed || Reflect.has(window, "sigoTerminalHost")) return;
  screenHooksExposed = true;
  exposeTestHooks();
}

/** 这一页的 Host 路径计数（开发面板与验收读）。 */
export function hostTerminalTraffic(): Readonly<HostTrafficCounts> {
  return hostTraffic.snapshot();
}

/** Host 路径上，Companion 流里仍收到了终端输出（不该发生）：记进「经主进程的输出」。 */
export function noteMainProcessOutput(bytes: number): void {
  hostTraffic.counts.mainOutputBytes += bytes;
}

/** Host 路径上，一段输入投进了端口（开发面板计数）。 */
export function notePortInput(bytes: number): void {
  hostTraffic.counts.portInputs++;
  hostTraffic.counts.portInputBytes += bytes;
}

/** 一条 Host 订阅：屏幕镜像，加取消（调用它）、暂停、恢复与拉取历史，以及接管与输入（SIGO-180）。 */
export interface HostTerminalObservation {
  readonly mirror: ScreenMirror;
  readonly subscription: TerminalSubscription;
}

export interface HostTerminalHandlers {
  /** 屏幕帧（尺寸、快照、增量）已应用到镜像。 */
  frame(...args: [...Parameters<TerminalSubscriptionHandlers["frame"]>, prepared?: boolean]): void;
  prepareGrid?(
    frame: Exclude<Parameters<TerminalSubscriptionHandlers["frame"]>[0], { kind: "size" }>,
    snapshot: ArrayBuffer,
    commit: () => void,
  ): boolean | "blocked";
  cancelGrid?(): void;
  sizePending?(): void;
  accountBytes?(bytes: number): void;
  /** 历史帧（追加、补页、重来）已应用到镜像：回看中的画面可能要重画。 */
  history(page: boolean, reset: boolean): void;
  /** 旧端口作废，活动屏模式要等新端口的快照。 */
  modesPending?(): void;
  /** 旧端口退出时，分开处理端口上未收到写入回执的粘贴。 */
  portReplaced?(): void;
  end: TerminalSubscriptionHandlers["end"];
  /** 接管通道的变化与每段输入的结果（SIGO-180）。 */
  control?: TerminalSubscriptionHandlers["control"];
  written?: TerminalSubscriptionHandlers["written"];
  unsent?: TerminalSubscriptionHandlers["unsent"];
  unknown?: TerminalSubscriptionHandlers["unknown"];
  screenTake?: TerminalSubscriptionHandlers["screenTake"];
  searchReady?: TerminalSubscriptionHandlers["searchReady"];
  /** kitty 图片的像素或放置已应用到镜像（SIGO-193）：视图要重摆图片图层。 */
  images?(): void;
  /** 程序经 OSC 52 要写系统剪贴板（SIGO-193）；写不写由调用方按焦点决定。选区 / 主选区的写入不交出来。 */
  clipboard?(text: string): void;
}

export interface HostTerminalRoute {
  /**
   * 订阅一个终端：帧应用到新建的镜像之后回调。推帧跟随渲染端的显示帧节拍（每画完一帧要下一批，SIGO-181），
   * 回看到缓存外的历史行时镜像自己向 Host 拉取。
   */
  observe(
    terminal: { readonly coreId: string; readonly address: string },
    handlers: HostTerminalHandlers,
  ): HostTerminalObservation;
}

/**
 * 一个窗格的查看路径：Host（桌面本机经 MessagePort；浏览器与经中继的电脑经远程 Host 通道），或终端 Host 不可用。
 * SIGO-187 起没有 Companion 带输出的流这条退路：渲染端不再本地解析 VT。
 */
export type TerminalRoute =
  | {
      readonly kind: "host";
      readonly route: HostTerminalRoute;
      /**
       * 接管不等仲裁就执行：桌面本机的 Host 收到 `take` 就 attach、紧跟的按键当场写进 core；Companion 内嵌的
       * 远程 Host 要等租约到了才执行，被拒时这次按键报没发出（ADR-0017「远程」）。接管被 Companion 拒绝时
       * 据此如实提示按键是否已经写进终端。
       */
      readonly takesBeforeArbitration: boolean;
    }
  | { readonly kind: "unavailable"; readonly reason: string };

/** 远程 Host 通道打不开时的原因（Companion 版本过旧，或它那台机器上终端 Host 加载不了）。 */
export const REMOTE_HOST_UNAVAILABLE =
  "这台电脑的 Companion 没有可用的终端 Host（版本过旧或 Host 加载失败）";

/**
 * 本窗格走哪条路径：桌面本机工作台走桌面的 Host（页面刚加载时先等握手），Host 不可用就报不可用；
 * 不在桌面壳里（本机浏览器）或经中继打开的电脑走 Companion 内嵌 Host 的远程通道（`remote` 给出端口），
 * 打不开时报不可用（SIGO-187 起没有 Companion 带输出的流这条退路）。
 */
export async function terminalRoute(
  local: boolean,
  remote?: () => Promise<TerminalHostClientPort | undefined>,
): Promise<TerminalRoute> {
  const connection = local ? await terminalHostReady() : undefined;
  if (connection) {
    if (connection.greeting.kind !== "hello")
      return { kind: "unavailable", reason: connection.greeting.reason };
    hostTraffic.register();
    return {
      kind: "host",
      route: hostRoute(localPortSource(connection.port)),
      takesBeforeArbitration: true,
    };
  }
  const port = await remote?.();
  if (!port) return { kind: "unavailable", reason: REMOTE_HOST_UNAVAILABLE };
  hostTraffic.register();
  return {
    kind: "host",
    route: hostRoute({ port, watch: () => () => {} }),
    takesBeforeArbitration: false,
  };
}

/**
 * 桌面本机的端口来源（P5）：Host 进程重启后主进程补发新端口，`watchTerminalHost` 通知订阅方在新端口上
 * 重新订阅；握手不是 hello 的新端口不采用（Host 不可用时换过去也画不出画面）。
 */
function localPortSource(port: MessagePort): HostPortSource {
  let current = port;
  return {
    get port() {
      return current;
    },
    watch(listener) {
      return watchTerminalHost((next) => {
        if (next.greeting.kind !== "hello") return;
        current = next.port;
        listener(next.port);
      });
    },
  };
}

function hostRoute(source: HostPortSource): HostTerminalRoute {
  return {
    observe(terminal, handlers) {
      const traffic = hostTraffic.counts;
      let ended = false;
      function closed() {
        if (ended) return;
        ended = true;
        traffic.activeSubscriptions--;
      }
      let subscription: TerminalSubscription | undefined;
      const mirror = new ScreenMirror(1, 1, {
        requestHistory: (first, count) => subscription?.requestHistory(first, count),
      });
      let waitingForSnapshot = false;
      let interruptedGrid = false;
      let batch: (() => void)[] | undefined;
      let budgetBlocked = false;
      let needsSnapshot = false;
      let ready: (() => void) | undefined;
      function finishBatch() {
        batch = undefined;
        budgetBlocked = false;
        needsSnapshot = false;
        ready?.();
        ready = undefined;
      }
      function cancelGrid() {
        // 被取消的候选 backing 可能已经改变尺寸，即使下一张快照回到镜像行列，也要重新交接。
        if (batch) interruptedGrid = true;
        handlers.cancelGrid?.();
        finishBatch();
      }
      function inOrder(apply: () => void) {
        if (budgetBlocked) needsSnapshot = true;
        else if (batch) batch.push(apply);
        else apply();
      }
      const modesPending = (resumeId?: number | null) => {
        cancelGrid();
        waitingForSnapshot = true;
        mirror.invalidateScreenModes(resumeId);
        handlers.modesPending?.();
      };
      subscription = subscribeAcrossHostPorts(
        source,
        terminal,
        {
          modeSnapshotExpected: modesPending,
          frame(frame, bytes, buffer, searchChanged) {
            traffic.frames++;
            traffic.frameBytes += bytes;
            handlers.accountBytes?.(bytes);
            // SIZE 后的快照自带完整行列。等待期间镜像和 Worker 都继续使用已显示的屏幕。
            if (frame.kind === "size") {
              cancelGrid();
              waitingForSnapshot = true;
              handlers.sizePending?.();
              return;
            }
            if (waitingForSnapshot && frame.kind !== "snapshot") return;
            const shown = mirror.getDimensions();
            const resized =
              frame.kind === "snapshot" &&
              (interruptedGrid || shown.cols !== frame.cols || shown.rows !== frame.rows);
            interruptedGrid = false;
            waitingForSnapshot = false;
            const apply = (prepared = false) => {
              mirror.apply(frame);
              handlers.frame(frame, bytes, buffer, searchChanged, prepared);
            };
            if (resized && handlers.prepareGrid) {
              const following: (() => void)[] = [];
              batch = following;
              const preparing = handlers.prepareGrid(frame, buffer, () => {
                if (batch !== following || ended) return;
                apply(true);
                for (const update of following) update();
                const refresh = needsSnapshot;
                finishBatch();
                // 预算不足期间 Host 继续推进；回收后重新订阅最新完整画面，避免无界缓存输出。
                if (refresh) {
                  subscription?.pause();
                  subscription?.resume();
                }
              });
              budgetBlocked = preparing === "blocked";
              if (preparing) return;
              finishBatch();
            }
            inOrder(apply);
          },
          history(frame, bytes) {
            traffic.historyFrames++;
            traffic.historyBytes += bytes;
            handlers.accountBytes?.(bytes);
            inOrder(() => {
              mirror.apply(frame);
              handlers.history(frame.page, frame.reset);
            });
          },
          // 附加内容（SIGO-193）：屏幕帧随之带 OSC 8 链接区段；图片进镜像，剪贴板交给调用方。
          extra(frame, bytes) {
            handlers.accountBytes?.(bytes);
            if (frame.kind === "clipboard") {
              if (frame.target === "standard") handlers.clipboard?.(frame.text);
              return;
            }
            inOrder(() => {
              mirror.apply(frame);
              handlers.images?.();
            });
          },
          end(reason) {
            cancelGrid();
            closed();
            handlers.end(reason);
          },
          ...(handlers.control && { control: handlers.control }),
          ...(handlers.written && { written: handlers.written }),
          ...(handlers.unsent && { unsent: handlers.unsent }),
          ...(handlers.unknown && { unknown: handlers.unknown }),
          ...(handlers.screenTake && { screenTake: handlers.screenTake }),
          ...(handlers.searchReady && { searchReady: handlers.searchReady }),
        },
        {
          // Host 每次 ready 最多下发一批。在准备放大画布期间，仅保留当前批次后续历史和附件。
          schedule: (tick) =>
            requestAnimationFrame(() => {
              if (batch && !budgetBlocked) ready = tick;
              else tick();
            }),
          portReplaced: () => {
            handlers.portReplaced?.();
            modesPending();
          },
        },
      );
      traffic.subscriptions++;
      traffic.activeSubscriptions++;
      const attached = subscription;
      return {
        mirror,
        subscription: Object.assign(
          () => {
            closed();
            cancelGrid();
            attached();
          },
          attached,
          {
            pause() {
              attached.pause();
              cancelGrid();
            },
          },
        ),
      };
    },
  };
}
