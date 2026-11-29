import {
  ScreenMirror,
  subscribeTerminal,
  type TerminalSubscription,
  type TerminalSubscriptionHandlers,
} from "@sigo/terminal-host/client";

import { terminalHostReady } from "../desktop/terminal-host.ts";
import { registerDevHudSection } from "../dev-hud/dev-hud-registry.ts";

// 终端 Host 查看路径（SIGO-179，ADR-0017）：开关打开时，桌面上打开的终端画面改由 Rust Host 直接从 core 取，
// 经 MessagePort 把屏幕差分送到渲染端的镜像，再交给现有渲染器。关掉开关一切照旧。
// 控制事件（接管、在场）仍走 Companion 的流，但那条流不带终端输出（`output: false`），所以终端输出字节
// 不再经桌面主进程转发。开发悬浮面板「Host 链路」分区按页计数，证明这一点。

/** 开关：`on` 时走 Host 路径（`sigo:debug:terminal-host`，没有界面入口，开发与验收手工写入）。 */
export const TERMINAL_HOST_SWITCH = "sigo:debug:terminal-host";

function switchedOn(): boolean {
  try {
    return localStorage.getItem(TERMINAL_HOST_SWITCH) === "on";
  } catch {
    // 读不到存储（隐私模式等）：按关处理。
    return false;
  }
}

const traffic = {
  subscriptions: 0,
  frames: 0,
  frameBytes: 0,
  historyFrames: 0,
  historyBytes: 0,
  mainOutputBytes: 0,
  portInputs: 0,
  portInputBytes: 0,
};
let registered = false;

function formatBytes(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;
}

function registerTraffic() {
  if (registered) return;
  registered = true;
  // 验收读计数（开关只是调试开关，SIGO-183 随开关一起删）：不必打开开发面板。
  Object.defineProperty(window, "sigoTerminalHost", {
    value: { traffic: hostTerminalTraffic },
    configurable: true,
  });
  registerDevHudSection({
    id: "host-route",
    title: "Host 链路",
    order: 1,
    rows: () => [
      { label: "订阅", value: String(traffic.subscriptions) },
      { label: "差分帧", value: `${traffic.frames} · ${formatBytes(traffic.frameBytes)}` },
      {
        label: "历史帧",
        value: `${traffic.historyFrames} · ${formatBytes(traffic.historyBytes)}`,
      },
      // Host 路径上从 Companion（经桌面主进程）收到的终端输出；应恒为 0。
      { label: "经主进程的输出", value: formatBytes(traffic.mainOutputBytes) },
      // SIGO-180：Host 路径上的按键、粘贴经端口直达 Host，不再每次一个 HTTP 请求。
      {
        label: "经端口的输入",
        value: `${traffic.portInputs} · ${formatBytes(traffic.portInputBytes)}`,
      },
    ],
  });
}

/** 这一页的 Host 路径计数（开发面板与验收读）。 */
export function hostTerminalTraffic(): Readonly<typeof traffic> {
  return { ...traffic };
}

/** Host 路径上，Companion 流里仍收到了终端输出（不该发生）：记进「经主进程的输出」。 */
export function noteMainProcessOutput(bytes: number): void {
  traffic.mainOutputBytes += bytes;
}

/** Host 路径上，一段输入投进了端口（开发面板计数）。 */
export function notePortInput(bytes: number): void {
  traffic.portInputs++;
  traffic.portInputBytes += bytes;
}

/** 一条 Host 订阅：屏幕镜像，加取消（调用它）、暂停、恢复与拉取历史，以及接管与输入（SIGO-180）。 */
export interface HostTerminalObservation {
  readonly mirror: ScreenMirror;
  readonly subscription: TerminalSubscription;
}

export interface HostTerminalHandlers {
  /** 屏幕帧（尺寸、快照、增量）已应用到镜像。 */
  frame: TerminalSubscriptionHandlers["frame"];
  /** 历史帧（追加、补页、重来）已应用到镜像：回看中的画面可能要重画。 */
  history(): void;
  end: TerminalSubscriptionHandlers["end"];
  /** 接管通道的变化与每段输入的结果（SIGO-180）。 */
  control?: TerminalSubscriptionHandlers["control"];
  written?: TerminalSubscriptionHandlers["written"];
  unsent?: TerminalSubscriptionHandlers["unsent"];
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
 * 本窗格要不要走 Host 路径：开关打开、在桌面本机工作台、Host 握手成功时给出路径，否则 undefined
 * （照旧走 Companion 的流）。页面刚加载时先等握手。
 */
export async function hostTerminalRoute(local: boolean): Promise<HostTerminalRoute | undefined> {
  if (!local || !switchedOn()) return undefined;
  const connection = await terminalHostReady();
  if (connection?.greeting.kind !== "hello") return undefined;
  registerTraffic();
  const { port } = connection;
  return {
    observe(terminal, handlers) {
      traffic.subscriptions++;
      let subscription: TerminalSubscription | undefined;
      const mirror = new ScreenMirror(1, 1, {
        requestHistory: (first, count) => subscription?.requestHistory(first, count),
      });
      subscription = subscribeTerminal(
        port,
        terminal,
        {
          frame(frame, bytes, buffer) {
            traffic.frames++;
            traffic.frameBytes += bytes;
            mirror.apply(frame);
            handlers.frame(frame, bytes, buffer);
          },
          history(frame, bytes) {
            traffic.historyFrames++;
            traffic.historyBytes += bytes;
            mirror.apply(frame);
            handlers.history();
          },
          end: (reason) => handlers.end(reason),
          ...(handlers.control && { control: handlers.control }),
          ...(handlers.written && { written: handlers.written }),
          ...(handlers.unsent && { unsent: handlers.unsent }),
        },
        { schedule: (tick) => requestAnimationFrame(tick) },
      );
      return { mirror, subscription };
    },
  };
}

export { ScreenMirror, type TerminalSubscription };
