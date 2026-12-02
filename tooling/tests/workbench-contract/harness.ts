// 工作台 API 契约测试的骨架：一份用例（cases.ts），按「传输 × 身份」参数化运行。
// 新增一种传输或身份只需写一个 `WorkbenchTransport` 适配器并登记进 workbench-contract.spec.ts，用例不动。
// 适配器只负责「把一条 POST 交给环境、把 Web `Response` 交回来」（`WorkbenchWire`）和「以什么身份连」
// （`localOwnerClient` / `trustedDeviceClient`）；状态码、流和探针读数的断言都在用例里。
import type { Browser } from "@playwright/test";

import type { ControlHolder } from "../../../contexts/terminals/src/contract.ts";
import type { startCore } from "../core-fixture.ts";
import type { TestDevice } from "../environment-client.ts";

export type ContractCore = Awaited<ReturnType<typeof startCore>>;

/** 一次 POST 的原始结果：Web `Response`（流式响应体）与环境下发的 AccessSession 变化。 */
export interface WireReply {
  response: Response;
  /** 新的 AccessSession；null 表示清除，undefined 表示没变（本机主人传输恒为 undefined）。 */
  session?: string | null | undefined;
}

/**
 * 传输：把一条工作台请求（路径、JSON 文本、当前 AccessSession）交给环境。
 * 桌面协议是进程内的 `Request → Response`，loopback 是本机 HTTP（Cookie 带会话），中继是端到端加密隧道。
 */
export interface WorkbenchWire {
  post(path: string, body: string, session: string | null, signal: AbortSignal): Promise<WireReply>;
}

export interface ContractReply {
  status: number;
  /** 按 JSON 解析的响应体；空体为 undefined。 */
  body: unknown;
  /** 环境回复的响应头（中继隧道只带状态码与内容类型，其余头不转发）。 */
  headers: Headers;
}

/** 一条 NDJSON 流：非 200 时 `body` 是错误体，`next` 立即结束。 */
export interface ContractStream {
  status: number;
  body: unknown;
  /** 下一条事件；流结束时为 undefined，超时抛错。 */
  next(timeoutMs?: number): Promise<unknown>;
  /** 一直读到满足条件的事件并返回它，之前的事件丢弃。 */
  until<T>(match: (event: unknown) => event is T, timeoutMs?: number): Promise<T>;
  close(): Promise<void>;
}

/** 一个已认证的客户端：本机主人（桌面窗口、本机浏览器）或某台受信设备。 */
export interface WorkbenchClient {
  /** 这一方接管后，其他查看者在控制事件里看到的 holder。 */
  readonly holder: ControlHolder;
  request(path: string, body?: object): Promise<ContractReply>;
  stream(path: string, body?: object): Promise<ContractStream>;
  /** 原样发一段请求体文本（不带设备证明），用来验请求体上限这类边界。 */
  requestText(path: string, text: string): Promise<ContractReply>;
  /** 不带设备证明发一次，只取状态码并丢掉响应体（歧义流由调用方关掉）；受信设备应为 403。 */
  probe(path: string, body?: object): Promise<number>;
}

/** 一次运行里的环境：同一个 core 上，按需开出互相独立的客户端。 */
export interface ContractEnvironment {
  environmentId: string;
  /**
   * 开一个新客户端（新窗口、新标签页、新设备），与已开的客户端同时有效。`label` 是设备名。
   */
  client(label: string): Promise<WorkbenchClient>;
  stop(): Promise<void>;
}

export interface TransportContext {
  /** 本次运行的临时根目录（已存在，状态目录等放在其下）。 */
  root: string;
  core: ContractCore;
  browser: Browser;
}

/** 契约用例的 id：传输适配器按 id 标注偏差。 */
export type ContractCaseId =
  | "directory"
  | "environment-stream"
  | "observe"
  | "observe-missing"
  | "terminal-bytes"
  | "take-and-input"
  | "input-core-stamp"
  | "contention"
  | "inbox-stream-mark"
  | "inbox-snapshot"
  | "layout-conflict"
  | "layout-watch"
  | "create-terminal"
  | "rerun"
  | "unknown-endpoint"
  | "handoff-report"
  | "oversized-body"
  | "core-choice"
  | "companion-onboarding"
  | "owner-devices"
  | "owner-tickets"
  | "device-policy";

export interface WorkbenchTransport {
  /** 传输名，如「桌面协议」「loopback」「中继」。 */
  name: string;
  /** 身份名，如「本机主人」「受信设备」。 */
  identity: string;
  /** 这个身份要不要为工作台接口提交设备证明（本机主人由传输层证明，受信设备要签）。 */
  proofRequired: boolean;
  /**
   * 能同时保持两个独立客户端吗；不能时写原因，多客户端用例跳过并带上原因。
   */
  multiClient: true | string;
  /**
   * 已知的跨传输行为差异：用例 id → 「偏差说明（后续票号）」。标注的用例按 `test.fail` 运行：
   * 仍不一致时算通过，一旦被修好就会报「意外通过」，提醒删掉这条标注。
   */
  deviations: Partial<Record<ContractCaseId, string>>;
  /**
   * 有值时这个传输不转发终端字节（HTTP 输入、带输出的查看流），值是原因：桌面协议的终端画面与输入只走
   * Rust Host 的端口（SIGO-183）。经 HTTP 收发终端字节的用例跳过并带上原因，查看流改用 `output: false`。
   */
  terminalBytes?: string;
  start(context: TransportContext): Promise<ContractEnvironment>;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  return text ? (JSON.parse(text) as unknown) : undefined;
}

/** 200 的 NDJSON 响应体逐行读。 */
function streamOf(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  abort: () => void,
): ContractStream {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  const lines: unknown[] = [];
  let done = false;
  async function next(timeoutMs = 10_000): Promise<unknown> {
    const deadline = Date.now() + timeoutMs;
    while (!lines.length && !done) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("流在时限内没有新事件。");
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = await Promise.race([
        reader.read(),
        new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), left);
        }),
      ]);
      clearTimeout(timer);
      if (result === "timeout") throw new Error("流在时限内没有新事件。");
      if (result.done) {
        done = true;
        break;
      }
      pending += result.value;
      for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n")) {
        lines.push(JSON.parse(pending.slice(0, end)));
        pending = pending.slice(end + 1);
      }
    }
    return lines.shift();
  }
  return {
    status: 200,
    body: undefined,
    next,
    async until<T>(match: (event: unknown) => event is T, timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs;
      while (true) {
        const event = await next(Math.max(1, deadline - Date.now()));
        if (event === undefined) throw new Error("流在等到目标事件之前结束。");
        if (match(event)) return event;
      }
    },
    async close() {
      done = true;
      await reader.cancel().catch(() => undefined);
      abort();
    },
  };
}

/** 发请求的公共部分：每条请求一个 AbortController，流关闭时一并中止。 */
async function send(
  wire: WorkbenchWire,
  path: string,
  body: string,
  session: string | null,
): Promise<{ reply: WireReply; abort: () => void }> {
  const controller = new AbortController();
  const timeout = AbortSignal.timeout(120_000);
  const reply = await wire.post(path, body, session, AbortSignal.any([controller.signal, timeout]));
  return { reply, abort: () => controller.abort() };
}

async function streamReply(reply: WireReply, abort: () => void): Promise<ContractStream> {
  const { response } = reply;
  if (response.status === 200 && response.body) return streamOf(response.body, abort);
  const body = await readJson(response).catch(() => undefined);
  abort();
  return {
    status: response.status,
    body,
    next: async () => undefined,
    until: () => Promise.reject(new Error(`流没有建立：${response.status}`)),
    close: async () => undefined,
  };
}

/** 本机主人：传输层已证明身份（桌面靠窗口边界），请求不带会话、不带设备证明。 */
export function localOwnerClient(wire: WorkbenchWire, holder: ControlHolder): WorkbenchClient {
  return {
    holder,
    async request(path, body = {}) {
      const { reply } = await send(wire, path, JSON.stringify(body), null);
      return {
        status: reply.response.status,
        headers: reply.response.headers,
        body: await readJson(reply.response),
      };
    },
    async stream(path, body = {}) {
      const { reply, abort } = await send(wire, path, JSON.stringify(body), null);
      return streamReply(reply, abort);
    },
    async requestText(path, text) {
      const { reply } = await send(wire, path, text, null);
      return {
        status: reply.response.status,
        headers: reply.response.headers,
        body: await readJson(reply.response),
      };
    },
    async probe(path, body = {}) {
      const { reply, abort } = await send(wire, path, JSON.stringify(body), null);
      await reply.response.body?.cancel().catch(() => undefined);
      abort();
      return reply.response.status;
    },
  };
}

/** 工作台各接口要的设备证明用途（与 Web 的 `workbenchProof` 一致）；不在表里的接口不带证明。 */
const PROOF_PURPOSES: Readonly<Record<string, string>> = {
  "/api/terminals": "directory",
  "/api/environment/stream": "directory",
  "/api/observe": "observe",
  "/api/layout": "layout-read",
  "/api/layout/watch": "layout-read",
  "/api/layout/edit": "layout-edit",
  "/api/terminal/rerun": "layout-edit",
  "/api/inbox": "inbox",
  "/api/inbox/stream": "inbox",
  "/api/inbox/mark": "inbox",
  "/api/devices": "devices",
  "/api/policy": "policy",
};

/**
 * 受信设备：带 AccessSession（随回复更新），按接口取挑战、用设备钥签证明。
 * `session` 是设备接入（grant、扫码 ticket）后拿到的会话。
 */
export function trustedDeviceClient(
  wire: WorkbenchWire,
  device: TestDevice,
  initialSession: string,
  holder: ControlHolder,
): WorkbenchClient {
  let session: string | null = initialSession;
  async function post(path: string, body: object) {
    const purpose = PROOF_PURPOSES[path];
    let proof = {};
    if (purpose) {
      const { reply } = await send(wire, "/api/challenge", JSON.stringify({ purpose }), session);
      if (reply.session !== undefined) session = reply.session;
      const challenge = (await readJson(reply.response)) as { challenge?: string } | undefined;
      if (reply.response.status !== 200 || !challenge?.challenge)
        throw new Error(`取 ${purpose} 挑战失败：${reply.response.status}`);
      proof = await device.prove(purpose, challenge.challenge);
    }
    const sent = await send(wire, path, JSON.stringify({ ...proof, ...body }), session);
    if (sent.reply.session !== undefined) session = sent.reply.session;
    return sent;
  }
  return {
    holder,
    async request(path, body = {}) {
      const { reply } = await post(path, body);
      return {
        status: reply.response.status,
        headers: reply.response.headers,
        body: await readJson(reply.response),
      };
    },
    async stream(path, body = {}) {
      const { reply, abort } = await post(path, body);
      return streamReply(reply, abort);
    },
    async requestText(path, text) {
      const { reply } = await send(wire, path, text, session);
      return {
        status: reply.response.status,
        headers: reply.response.headers,
        body: await readJson(reply.response),
      };
    },
    async probe(path, body = {}) {
      const { reply, abort } = await send(wire, path, JSON.stringify(body), session);
      await reply.response.body?.cancel().catch(() => undefined);
      abort();
      return reply.response.status;
    },
  };
}
