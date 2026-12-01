import type { Page } from "@playwright/test";
import { readTerminalEvents, terminalDirectorySchema } from "@sigo/terminals/contract";

// 页面发往环境的 `/api/*` 请求，两种传输同一套观察与干预：
// - 经中继：每个请求是一条端到端加密隧道，Playwright 的 route 拦不到，也读不到明文。这里观察加密前的请求
//   （Web 的中继客户端把 `{path, body, session}` 编成字节后再加密），扣住或丢掉的是那条隧道的密文帧；
// - 本机工作台：同源 `fetch("/api/…")`（本机主人 cookie），这里包一层 `window.fetch` 记请求体、扣住或丢掉回复。
// 能按路径扣住下一条请求，或在环境已经处理请求后丢掉它的回复，模拟回执丢失。
// 只在测试页面里注入，产品代码没有任何钩子。

export interface ApiRequestRecord {
  path: string;
  body: unknown;
}

interface ApiProbe {
  requests: ApiRequestRecord[];
  hold(path: string, match?: string): void;
  lose(path: string, match?: string): void;
  holdReply(path: string, match?: string): void;
  held(): number;
  release(): void;
}

declare global {
  interface Window {
    apiProbe?: ApiProbe;
  }
}

function probe() {
  type Action = "hold" | "hold-reply" | "lose" | undefined;
  const requests: ApiRequestRecord[] = [];
  const rules: { path: string; match: string | undefined; action: NonNullable<Action> }[] = [];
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

  // 本机工作台：同源 `/api/*` 直接 fetch。
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const here = new URL(location.href);
    if (
      url.protocol !== here.protocol ||
      url.host !== here.host ||
      !url.pathname.startsWith("/api/")
    )
      return nativeFetch(request);
    const body = request.body ? await request.clone().text() : "";
    let parsed: unknown;
    try {
      parsed = body ? (JSON.parse(body) as unknown) : undefined;
    } catch {
      parsed = body;
    }
    requests.push({ path: url.pathname, body: parsed });
    const index = rules.findIndex(
      ({ path, match }) => path === url.pathname && (!match || body.includes(match)),
    );
    const action = index < 0 ? undefined : rules.splice(index, 1)[0]?.action;
    if (action === "hold") await new Promise<void>((resolve) => held.push(resolve));
    const response = await nativeFetch(request);
    if (action === "hold-reply") await new Promise<void>((resolve) => held.push(resolve));
    if (action !== "lose") return response;
    // 环境已处理请求：丢掉回复，页面不知道请求是否送达。
    await response.body?.cancel();
    throw new TypeError("Failed to fetch");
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
  window.apiProbe = {
    requests,
    hold: (path, match) => rules.push({ path, match, action: "hold" }),
    lose: (path, match) => rules.push({ path, match, action: "lose" }),
    holdReply: (path, match) => rules.push({ path, match, action: "hold-reply" }),
    held: () => held.length,
    release() {
      for (const send of held.splice(0)) send();
    },
  };
}

export async function installApiProbe(page: Page) {
  await page.addInitScript(probe);
  return {
    /** 已发出的 `/api/*` 请求（可按路径过滤）。 */
    requests: (path?: string) =>
      page.evaluate(
        (filter) =>
          (window.apiProbe?.requests ?? []).filter(({ path }) => !filter || path === filter),
        path,
      ),
    /** 扣住下一条该路径（且请求体含 match）的请求，直到 release。 */
    hold: (path: string, match?: string) =>
      page.evaluate(([value, text]) => window.apiProbe?.hold(value, text), [path, match] as const),
    /** 下一条该路径（且请求体含 match）的请求送达环境后丢掉回复。 */
    lose: (path: string, match?: string) =>
      page.evaluate(([value, text]) => window.apiProbe?.lose(value, text), [path, match] as const),
    /** 本机工作台：请求已完成，暂扣回执让编辑仍处于等待状态。 */
    holdReply: (path: string, match?: string) =>
      page.evaluate(([value, text]) => window.apiProbe?.holdReply(value, text), [
        path,
        match,
      ] as const),
    held: () => page.evaluate(() => window.apiProbe?.held() ?? 0),
    release: () => page.evaluate(() => window.apiProbe?.release()),
  };
}

/** 页面在本标签页保存的 AccessSession（Web 存在 sessionStorage）。 */
export function pageAccessSession(page: Page) {
  return page.evaluate(
    () =>
      Object.entries(sessionStorage).find(([key]) => key.startsWith("sigo-relay-session:"))?.[1],
  );
}

/** 第二条独立查看流取得同一终端的控制权，用于验证前台失权。 */
export async function takeControlFromOtherViewer(page: Page, address: string) {
  return (await claimOtherViewerControl(page, address, false)).status;
}

/** 在原同源 fetch 中消费控制回执，给会话范围验收使用。 */
export function takeControlReceiptFromOtherViewer(page: Page, address: string) {
  return claimOtherViewerControl(page, address, true);
}

async function claimOtherViewerControl(page: Page, address: string, readReceipt: boolean) {
  const body: unknown = await page.evaluate(async () => {
    const response = await fetch("/api/terminals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!response.ok) throw new Error("读取终端目录失败 " + response.status);
    return response.json();
  });
  const directory = terminalDirectorySchema.parse(body);
  const core = directory.cores.find((candidate) =>
    candidate.terminals.some((item) => item.address === address),
  );
  if (!core) throw new Error("隔离 core 中找不到目标终端");
  const reference = { environmentId: directory.environmentId, coreId: core.coreId, address };
  const reader = await page.evaluateHandle(async (reference) => {
    const controller = new AbortController();
    Reflect.set(window, "stopCompetingViewer", () => controller.abort());
    const response = await fetch("/api/observe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference, output: false }),
      signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new Error("独立查看流失败 " + response.status);
    return response.body.pipeThrough(new TextDecoderStream()).getReader();
  }, reference);
  async function* chunks() {
    while (true) {
      const chunk = await reader.evaluate((source) => source.read());
      if (chunk.done) return;
      yield chunk.value;
    }
  }
  try {
    for await (const event of readTerminalEvents(chunks())) {
      if (event.kind !== "control") continue;
      return await page.evaluate(
        async ({ streamId, generation, readReceipt }) => {
          const result = await fetch("/api/terminal/control", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ streamId, generation, grid: { cols: 75, rows: 23 } }),
          });
          const receipt: unknown = readReceipt && result.ok ? await result.json() : undefined;
          return { streamId, status: result.status, receipt };
        },
        { streamId: event.streamId, generation: event.generation, readReceipt },
      );
    }
    throw new Error("独立查看流提前结束");
  } finally {
    await reader.dispose();
  }
}
