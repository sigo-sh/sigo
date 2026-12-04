import type { Page } from "@playwright/test";

// 数据通道闸门（ADR-0028）：在页面主线程与数据通道 worker 之间扣住远程电脑的消息，固定「等第一屏」期间的时序。
// 被扣住的只是消息的交付时刻，放行后原样送达；画面与字节仍经真实中继从隔离 PTY 来。
// - `link`：主线程回给 worker 的中继隧道材料（`{t:"link", link:{kind:"relay"}}`）。扣住时远程电脑的数据通道还没开，
//   远端 PTY 收不到挂载、接管与输入。
// - `ready`：worker 报给主线程的「第一屏已收齐」（只扣远程挂载的）。扣住时接管与改尺寸已发到远端，主区仍在等。

export type ChannelGateKind = "link" | "ready";

interface GateState {
  holding: Record<ChannelGateKind, boolean>;
  held: Record<ChannelGateKind, (() => void)[]>;
}

declare global {
  interface Window {
    sigoChannelGate?: {
      hold(kind: ChannelGateKind): void;
      held(kind: ChannelGateKind): number;
      release(kind: ChannelGateKind): void;
    };
  }
}

/**
 * 必须在 `page.goto` 之前安装：数据通道 worker 在第一个终端挂载时创建。`holding` 里的闸门从页面一开始就扣着
 * （直接打开远程终端地址时，页面还没机会调 `hold`）。
 */
export async function installChannelGate(page: Page, holding: readonly ChannelGateKind[] = []) {
  await page.addInitScript((initial: readonly ChannelGateKind[]) => {
    const state: GateState = {
      holding: { link: initial.includes("link"), ready: initial.includes("ready") },
      held: { link: [], ready: [] },
    };
    /** 经中继的电脑（收到过中继隧道材料的 route）与挂在它们上面的挂载。 */
    const relayRoutes = new Set<string>();
    const mountRoutes = new Map<number, string>();
    const NativeWorker = Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        if (args[1]?.name !== "sigo-terminal-channel") return;
        const post = this.postMessage.bind(this) as (message: unknown, transfer?: unknown) => void;
        this.postMessage = (message: unknown, transfer?: unknown) => {
          const data = message as {
            t?: string;
            mountId?: number;
            environmentId?: string;
            route?: string;
            link?: { kind?: string };
          };
          if (data?.t === "mount" && data.mountId && data.environmentId)
            mountRoutes.set(data.mountId, data.environmentId);
          if (data?.t === "link" && data.link?.kind === "relay" && data.route) {
            relayRoutes.add(data.route);
            if (state.holding.link) {
              state.held.link.push(() => post(message, transfer));
              return;
            }
          }
          post(message, transfer);
        };
        this.addEventListener(
          "message",
          (event) => {
            const data = event.data as { t?: string; mountId?: number } | undefined;
            if (!state.holding.ready || !event.isTrusted || data?.t !== "ready") return;
            const route = data.mountId === undefined ? undefined : mountRoutes.get(data.mountId);
            if (!route || !relayRoutes.has(route)) return;
            event.stopImmediatePropagation();
            state.held.ready.push(() =>
              this.dispatchEvent(new MessageEvent("message", { data: event.data })),
            );
          },
          { capture: true },
        );
      }
    };
    window.sigoChannelGate = {
      hold(kind) {
        state.holding[kind] = true;
      },
      held: (kind) => state.held[kind].length,
      release(kind) {
        state.holding[kind] = false;
        for (const deliver of state.held[kind].splice(0)) deliver();
      },
    };
  }, holding);
  const gate = (kind: ChannelGateKind) => ({
    hold: () => page.evaluate((k) => window.sigoChannelGate!.hold(k), kind),
    held: () => page.evaluate((k) => window.sigoChannelGate!.held(k), kind),
    release: () => page.evaluate((k) => window.sigoChannelGate!.release(k), kind),
  });
  return { link: gate("link"), ready: gate("ready") };
}

export type ChannelGate = Awaited<ReturnType<typeof installChannelGate>>;
