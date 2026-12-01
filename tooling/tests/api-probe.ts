import type { Page } from "@playwright/test";
import { responseFrame } from "@sigo/relay/contract";
import { readTerminalEvents, terminalDirectorySchema } from "@sigo/terminals/contract";

// 页面发往环境的 `/api/*` 请求，两种传输同一套观察与干预：
// - 经中继：在浏览器的加密边界观察 `{path, body, session}`，并按密文认证标签找到对应的 WebSocket。
//   可扣住请求、丢掉响应，或读取响应状态并暂缓观察流中的指定帧。
// - 本机工作台：同源 `fetch("/api/…")`（本机主人 cookie），这里包一层 `window.fetch` 记请求体、扣住或丢掉回复。
// 能按路径扣住下一条请求，或在环境已经处理请求后丢掉它的回复，模拟回执丢失。
// 只在测试页面里注入，产品代码没有任何钩子。

export interface ApiRequestRecord {
  path: string;
  body: unknown;
  /** 启用中继响应探针时记录的环境状态码。 */
  status?: number;
}

interface RequestMatch {
  path: string;
  match?: string;
}

interface RelayResponseGate extends RequestMatch {
  data?: string;
}

interface ApiProbe {
  requests: ApiRequestRecord[];
  hold(path: string, match?: string): void;
  lose(path: string, match?: string): void;
  holdReply(path: string, match?: string): void;
  held(): number;
  release(): void;
  holdRelayResponse(gate: RelayResponseGate): void;
  heldRelayResponses(): number;
  releaseRelayResponses(): void;
}

declare global {
  interface Window {
    apiProbe?: ApiProbe;
  }
}

interface ApiProbeOptions {
  initialHold?: RequestMatch;
  relayResponses?: boolean;
  relayEmptyResponse?: RequestMatch & { status: number };
}

function probe({
  options: config,
  frames,
}: {
  options: ApiProbeOptions;
  frames: typeof responseFrame;
}) {
  type RelayRequest = { request: ApiRequestRecord; body: string; emptyStatus?: number };
  const requests: ApiRequestRecord[] = [];
  const rules: {
    path: string;
    match?: string | undefined;
    action: "hold" | "hold-reply" | "lose";
  }[] = config.initialHold ? [{ ...config.initialHold, action: "hold" }] : [];
  const pending = new Map<string, RelayRequest>();
  const held: (() => void)[] = [];
  const responseGates: RelayResponseGate[] = [];
  const heldResponses: (() => void)[] = [];
  const incoming = new WeakMap<ArrayBuffer, RelayRequest>();
  const decoder = new TextDecoder();

  function bytesOf(data: BufferSource) {
    return ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
  }

  // 隧道会在密文前拼接临时公钥，尾部仍是 AES-GCM 的 16 字节认证标签。
  const frameTag = (data: BufferSource) => String.fromCharCode(...bytesOf(data).subarray(-16));
  function takeAction(path: string, body: string) {
    const index = rules.findIndex(
      (rule) => rule.path === path && (!rule.match || body.includes(rule.match)),
    );
    return index < 0 ? undefined : rules.splice(index, 1)[0]?.action;
  }

  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  crypto.subtle.encrypt = async (algorithm, key, data) => {
    const plain = decoder.decode(data);
    if (!plain.startsWith('{"path":"/api/')) return encrypt(algorithm, key, data);
    const parsed: unknown = parseRequestBody(plain);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("session" in parsed) ||
      !("path" in parsed) ||
      typeof parsed.path !== "string" ||
      !("body" in parsed) ||
      typeof parsed.body !== "string"
    )
      return encrypt(algorithm, key, data);
    const request = { path: parsed.path, body: parseRequestBody(parsed.body) };
    requests.push(request);
    const encrypted = await encrypt(algorithm, key, data);
    pending.set(frameTag(encrypted), { request, body: parsed.body });
    return encrypted;
  };

  function parseRequestBody(body: string): unknown {
    try {
      return body ? JSON.parse(body) : undefined;
    } catch {
      return body;
    }
  }

  if (config.relayResponses || config.relayEmptyResponse) {
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    const encoder = new TextEncoder();
    let emptyResponse = config.relayEmptyResponse;
    // 在页面正常解密后读取响应状态或暂缓一个帧，保留密文传输与服务端处理。
    crypto.subtle.decrypt = async (algorithm, key, data) => {
      const plain = await decrypt(algorithm, key, data);
      const buffer = ArrayBuffer.isView(data) ? data.buffer : data;
      const entry = buffer instanceof ArrayBuffer && incoming.get(buffer);
      if (!entry) return plain;
      const bytes = new Uint8Array(plain);
      if (bytes[0] === frames.headers) {
        const head: unknown = JSON.parse(decoder.decode(bytes.subarray(1)));
        if (
          head &&
          typeof head === "object" &&
          "status" in head &&
          typeof head.status === "number"
        ) {
          if (
            emptyResponse?.path === entry.request.path &&
            (!emptyResponse.match || entry.body.includes(emptyResponse.match))
          ) {
            entry.emptyStatus = emptyResponse.status;
            emptyResponse = undefined;
          }
          entry.request.status = entry.emptyStatus ?? head.status;
          if (entry.emptyStatus !== undefined) {
            const replacement = encoder.encode(
              JSON.stringify({ ...head, status: entry.emptyStatus }),
            );
            const frame = new Uint8Array(replacement.length + 1);
            frame[0] = frames.headers;
            frame.set(replacement, 1);
            return frame.buffer;
          }
        }
      }
      if (entry.emptyStatus !== undefined) return Uint8Array.of(frames.end).buffer;
      const index = responseGates.findIndex(
        (gate) =>
          gate.path === entry.request.path &&
          (!gate.match || entry.body.includes(gate.match)) &&
          (gate.data
            ? bytes[0] === frames.data && decoder.decode(bytes.subarray(1)).includes(gate.data)
            : bytes[0] === frames.headers),
      );
      if (index >= 0) {
        responseGates.splice(index, 1);
        await new Promise<void>((resolve) => heldResponses.push(resolve));
      }
      return plain;
    };
  }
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
    requests.push({ path: url.pathname, body: parseRequestBody(body) });
    const action = takeAction(url.pathname, body);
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
    #entry: RelayRequest | undefined;

    override send(data: Parameters<WebSocket["send"]>[0]) {
      if (
        this.#tunnel &&
        !this.#sent &&
        (data instanceof ArrayBuffer || ArrayBuffer.isView(data))
      ) {
        this.#sent = true;
        const tag = frameTag(data);
        this.#entry = pending.get(tag);
        pending.delete(tag);
        const action = this.#entry && takeAction(this.#entry.request.path, this.#entry.body);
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
        if (
          (config.relayResponses || config.relayEmptyResponse) &&
          this.#entry &&
          event instanceof MessageEvent &&
          event.data instanceof ArrayBuffer
        )
          incoming.set(event.data, this.#entry);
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
    holdRelayResponse: (gate) => responseGates.push(gate),
    heldRelayResponses: () => heldResponses.length,
    releaseRelayResponses() {
      for (const resume of heldResponses.splice(0)) resume();
    },
  };
}

export async function installApiProbe(page: Page, options: ApiProbeOptions = {}) {
  await page.addInitScript(probe, { options, frames: responseFrame });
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
    /** 暂缓一个匹配的中继响应帧。提供 data 时匹配数据帧，否则匹配响应头。 */
    holdRelayResponse: (gate: RelayResponseGate) =>
      page.evaluate((value) => window.apiProbe?.holdRelayResponse(value), gate),
    heldRelayResponses: () => page.evaluate(() => window.apiProbe?.heldRelayResponses() ?? 0),
    releaseRelayResponses: () => page.evaluate(() => window.apiProbe?.releaseRelayResponses()),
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
