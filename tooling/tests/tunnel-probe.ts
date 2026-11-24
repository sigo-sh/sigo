import type { Page } from "@playwright/test";

// 浏览器经中继访问环境时，每个 `/api/*` 请求是一条端到端加密隧道，Playwright 的 route 拦不到，也读不到明文。
// 这里在页面里观察加密前的请求（Web 的中继客户端把 `{path, body, session}` 编成字节后再加密），
// 并能按路径扣住下一条请求的密文帧，或在环境已经处理请求后丢掉它的回复，模拟回执丢失。
// 只在测试页面里注入，产品代码没有任何钩子。

export interface TunnelRequestRecord {
  path: string;
  body: unknown;
}

interface TunnelProbe {
  requests: TunnelRequestRecord[];
  hold(path: string, match?: string): void;
  lose(path: string, match?: string): void;
  held(): number;
  release(): void;
}

declare global {
  interface Window {
    tunnelProbe?: TunnelProbe;
  }
}

function probe() {
  type Action = "hold" | "lose" | undefined;
  const requests: TunnelRequestRecord[] = [];
  const rules: { path: string; match: string | undefined; action: "hold" | "lose" }[] = [];
  // 隧道请求按编码顺序排队；每条隧道只发一帧（加密后的请求），按顺序领取对应的动作。
  const pending: Action[] = [];
  const held: (() => void)[] = [];
  const encode = TextEncoder.prototype.encode;
  TextEncoder.prototype.encode = function (input?: string) {
    if (typeof input === "string" && input.startsWith('{"path":"/api/')) {
      try {
        const parsed = JSON.parse(input) as { path: unknown; body: unknown };
        if (typeof parsed.path === "string" && typeof parsed.body === "string") {
          requests.push({
            path: parsed.path,
            body: parsed.body ? (JSON.parse(parsed.body) as unknown) : undefined,
          });
          const body = parsed.body;
          const index = rules.findIndex(
            ({ path, match }) => path === parsed.path && (!match || body.includes(match)),
          );
          pending.push(index < 0 ? undefined : rules.splice(index, 1)[0]?.action);
        }
      } catch {
        // 不是隧道请求。
      }
    }
    return encode.call(this, input);
  };

  const NativeSocket = window.WebSocket;
  class ProbedSocket extends NativeSocket {
    #tunnel = new URL(this.url).pathname.endsWith("/browser");
    #sent = false;
    #lose = false;

    override send(data: Parameters<WebSocket["send"]>[0]) {
      if (this.#tunnel && !this.#sent) {
        this.#sent = true;
        const action = pending.shift();
        if (action === "hold") {
          held.push(() => super.send(data));
          return;
        }
        this.#lose = action === "lose";
      }
      super.send(data);
    }

    override addEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (!listener) return;
      if (type !== "message") return super.addEventListener(type, listener, options);
      const wrapped = (event: Event) => {
        // 环境已处理请求并回了响应头：丢掉它并断开，客户端不知道请求是否送达。
        if (this.#lose && this.#sent) {
          this.#lose = false;
          this.close();
          return;
        }
        if (typeof listener === "function") listener.call(this, event);
        else listener.handleEvent(event);
      };
      super.addEventListener(type, wrapped, options);
    }
  }
  window.WebSocket = ProbedSocket;
  window.tunnelProbe = {
    requests,
    hold: (path, match) => rules.push({ path, match, action: "hold" }),
    lose: (path, match) => rules.push({ path, match, action: "lose" }),
    held: () => held.length,
    release() {
      for (const send of held.splice(0)) send();
    },
  };
}

export async function installTunnelProbe(page: Page) {
  await page.addInitScript(probe);
  return {
    /** 已发出的隧道请求（可按路径过滤）。 */
    requests: (path?: string) =>
      page.evaluate(
        (filter) =>
          (window.tunnelProbe?.requests ?? []).filter(({ path }) => !filter || path === filter),
        path,
      ),
    /** 扣住下一条该路径（且请求体含 match）的请求，直到 release。 */
    hold: (path: string, match?: string) =>
      page.evaluate(([value, text]) => window.tunnelProbe?.hold(value, text), [
        path,
        match,
      ] as const),
    /** 下一条该路径（且请求体含 match）的请求送达环境后丢掉回复。 */
    lose: (path: string, match?: string) =>
      page.evaluate(([value, text]) => window.tunnelProbe?.lose(value, text), [
        path,
        match,
      ] as const),
    held: () => page.evaluate(() => window.tunnelProbe?.held() ?? 0),
    release: () => page.evaluate(() => window.tunnelProbe?.release()),
  };
}

/** 页面在本标签页保存的 AccessSession（Web 存在 sessionStorage）。 */
export function pageAccessSession(page: Page) {
  return page.evaluate(
    () =>
      Object.entries(sessionStorage).find(([key]) =>
        key.startsWith("herdbeat-relay-session:"),
      )?.[1],
  );
}
