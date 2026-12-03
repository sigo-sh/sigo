import { randomBytes } from "node:crypto";
import { createConnection, type Socket } from "node:net";

/** 连上的 core 与预期身份不一致：调用方应结束当前订阅，等目录给出新 core 后重新开始（SIGO-195 review C5）。 */
export class CoreIdentityChangedError extends Error {
  override name = "CoreIdentityChangedError";
  constructor() {
    super("Core identity changed.");
  }
}

/** core 回的东西不合协议（帧不完整、回复缺字段、握手不认识）：对调用方而言这台 core 此刻不可用。 */
export class CoreProtocolError extends Error {
  override name = "CoreProtocolError";
}

/**
 * 这个异常是不是「core 此刻不可用」：协议错误、core 拒绝、身份变了、终端不能输入、连接层系统错误
 * （ECONNREFUSED、ENOENT、EPIPE…）、中止或超时。其余（TypeError 等）是调用方自己的缺陷，应继续抛出。
 */
export function isCoreFailure(error: unknown): boolean {
  if (
    error instanceof CoreProtocolError ||
    error instanceof CoreIdentityChangedError ||
    error instanceof CoreInputUnavailable
  )
    return true;
  if (!(error instanceof Error)) return false;
  if (error.name === "AbortError" || error.name === "TimeoutError") return true;
  return "code" in error && typeof error.code === "string" && error.code.startsWith("E");
}

const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const RPC_TIMEOUT_MS = 3000;
const HEADER_BYTES = 9;
const DATA = 0;
const CREDIT = 1;
const CLOSE = 2;
const RESIZE = 3;

class CoreReader {
  readonly #chunks: AsyncIterator<Buffer>;
  #chunk: Buffer = Buffer.alloc(0);

  constructor(socket: Socket) {
    this.#chunks = socket[Symbol.asyncIterator]();
  }

  async #fill(): Promise<boolean> {
    if (!this.#chunk.length) {
      const next = await this.#chunks.next();
      if (next.done) return false;
      this.#chunk = next.value;
    }
    return true;
  }

  async #take(length: number): Promise<Buffer> {
    const buffer = Buffer.allocUnsafe(length);
    let offset = 0;
    while (offset < length) {
      if (!(await this.#fill())) throw new CoreProtocolError("Incomplete core frame.");
      const count = this.#chunk.copy(buffer, offset);
      this.#chunk = this.#chunk.subarray(count);
      offset += count;
    }
    return buffer;
  }

  async line(): Promise<Buffer> {
    const parts: Buffer[] = [];
    let length = 0;
    while (await this.#fill()) {
      const newline = this.#chunk.indexOf(10);
      const count = newline < 0 ? this.#chunk.length : newline;
      parts.push(this.#chunk.subarray(0, count));
      length += count;
      if (length > MAX_MESSAGE_BYTES) throw new CoreProtocolError("Core line exceeds limit.");
      this.#chunk = this.#chunk.subarray(count + (newline < 0 ? 0 : 1));
      if (newline >= 0) return Buffer.concat(parts, length);
    }
    throw new CoreProtocolError("Incomplete core reply.");
  }

  async frame() {
    if (!(await this.#fill())) return undefined;
    const header = await this.#take(HEADER_BYTES);
    const length = header.readUInt32LE(5);
    if (length > MAX_MESSAGE_BYTES) throw new CoreProtocolError("Core frame exceeds limit.");
    return {
      channel: header.readUInt32LE(),
      kind: header.readUInt8(4),
      data: await this.#take(length),
    };
  }
}

function frame(channel: number, kind: number, data: Buffer): Buffer {
  const message = Buffer.allocUnsafe(HEADER_BYTES + data.length);
  message.writeUInt32LE(channel);
  message.writeUInt8(kind, 4);
  message.writeUInt32LE(data.length, 5);
  data.copy(message, HEADER_BYTES);
  return message;
}

function request(id: number, method: string, params: object): string {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params });
}

class CoreRpcError extends CoreProtocolError {
  readonly kind: unknown;

  constructor(kind: unknown) {
    super("Core rejected an RPC request.");
    this.kind = kind;
  }
}

function readReply(message: Buffer, id: number): unknown {
  const reply: unknown = JSON.parse(message.toString());
  if (
    typeof reply !== "object" ||
    reply === null ||
    !("jsonrpc" in reply) ||
    reply.jsonrpc !== "2.0" ||
    !("id" in reply) ||
    reply.id !== id
  ) {
    throw new CoreProtocolError("Invalid core RPC reply.");
  }
  if ("error" in reply) {
    const error = reply.error;
    const data = typeof error === "object" && error && "data" in error ? error.data : undefined;
    throw new CoreRpcError(
      typeof data === "object" && data && "kind" in data ? data.kind : undefined,
    );
  }
  if (!("result" in reply)) throw new CoreProtocolError("Missing core RPC result.");
  return reply.result;
}

async function helloIdentity(socket: Socket, reader: CoreReader, framed: boolean) {
  socket.write(request(1, "hello", { generation: 1, ...(framed && { framed }) }) + "\n");
  const result = readReply(await reader.line(), 1);
  if (
    typeof result !== "object" ||
    result === null ||
    !("generation" in result) ||
    result.generation !== 1 ||
    (framed && (!("framed" in result) || result.framed !== true)) ||
    !("core" in result) ||
    typeof result.core !== "object" ||
    result.core === null ||
    !("id" in result.core) ||
    typeof result.core.id !== "string" ||
    !result.core.id
  ) {
    throw new CoreProtocolError("Unsupported core handshake.");
  }
  const name =
    "name" in result.core && typeof result.core.name === "string" ? result.core.name : null;
  return { id: result.core.id, name };
}

async function hello(socket: Socket, reader: CoreReader, framed: boolean): Promise<string> {
  return (await helloIdentity(socket, reader, framed)).id;
}

interface LandedTerminalFile {
  path: string;
  foreground: string | undefined;
}

function terminalForeground(foreground: unknown): string | undefined {
  if (
    typeof foreground === "object" &&
    foreground &&
    "name" in foreground &&
    typeof foreground.name === "string"
  )
    return foreground.name;
}

export interface CoreFileTransfer {
  chunk(offset: number, data: Buffer): Promise<void>;
  finish(): Promise<LandedTerminalFile>;
  close(): void;
}

/** 独立连接按片上传。关闭前通知 core 丢弃尚未完成的传输。 */
export async function openCoreFileTransfer(
  path: string,
  coreId: string,
  address: string,
  name: string,
  bytes: number,
  expected: { pid: number; createdMs: number },
  signal: AbortSignal,
): Promise<CoreFileTransfer> {
  signal.throwIfAborted();
  const socket = createConnection({ path });
  const reader = new CoreReader(socket);
  const transfer = randomBytes(16).toString("hex");
  let id = 1;
  let begun = false;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    if (begun && !socket.destroyed) {
      socket.end(frame(0, DATA, Buffer.from(request(++id, "terminal.put_abort", { transfer }))));
    } else socket.destroy();
  }
  signal.addEventListener("abort", close, { once: true });
  socket.setTimeout(RPC_TIMEOUT_MS, () => socket.destroy());
  async function call(method: string, params: object) {
    signal.throwIfAborted();
    if (closed) throw new CoreProtocolError("Core file transfer is closed.");
    const requestId = ++id;
    socket.write(frame(0, DATA, Buffer.from(request(requestId, method, params))));
    const reply = await reader.frame();
    if (reply?.channel !== 0 || reply.kind !== DATA)
      throw new CoreProtocolError("Missing core file reply.");
    signal.throwIfAborted();
    return readReply(reply.data, requestId);
  }
  async function instance() {
    const value = await call("terminal.get", { terminal: address });
    if (
      !value ||
      typeof value !== "object" ||
      !("state" in value) ||
      value.state !== "live" ||
      !("created_ms" in value) ||
      value.created_ms !== expected.createdMs ||
      !("pid" in value) ||
      value.pid !== expected.pid
    )
      throw new CoreProtocolError("Terminal is unavailable for file transfer.");
    return terminalForeground("foreground" in value ? value.foreground : undefined);
  }
  try {
    if ((await hello(socket, reader, true)) !== coreId) throw new CoreIdentityChangedError();
    await instance();
    begun = true;
    const reply = await call("terminal.put_begin", { terminal: address, name, bytes, transfer });
    if (
      !reply ||
      typeof reply !== "object" ||
      !("transfer" in reply) ||
      reply.transfer !== transfer
    )
      throw new CoreProtocolError("Invalid core file begin reply.");
    socket.setTimeout(0);
    return {
      async chunk(offset: number, data: Buffer) {
        socket.setTimeout(RPC_TIMEOUT_MS);
        const reply = await call("terminal.put_chunk", {
          transfer,
          offset,
          data: data.toString("base64"),
        });
        if (
          !reply ||
          typeof reply !== "object" ||
          !("bytes" in reply) ||
          reply.bytes !== offset + data.byteLength
        )
          throw new CoreProtocolError("Invalid core file chunk reply.");
        socket.setTimeout(0);
      },
      async finish() {
        socket.setTimeout(RPC_TIMEOUT_MS);
        await instance();
        const reply = await call("terminal.put_finish", { transfer });
        begun = false;
        if (
          !reply ||
          typeof reply !== "object" ||
          !("bytes" in reply) ||
          reply.bytes !== bytes ||
          !("path" in reply) ||
          typeof reply.path !== "string"
        )
          throw new CoreProtocolError("Invalid core file finish reply.");
        return { path: reply.path, foreground: await instance() };
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

/** 宿主 core 的 terminal.put 经已配置的机器连接分块转发，由目标 core 保存文件。 */
export async function putMachineTerminalFile(
  socketPath: string,
  route: {
    hostCoreId: string;
    coreId: string;
    machineName: string;
    address: string;
    pid: number;
    createdMs: number;
  },
  name: string,
  bytes: Buffer,
  signal: AbortSignal,
): Promise<LandedTerminalFile | undefined> {
  signal.throwIfAborted();
  const socket = createConnection({ path: socketPath, signal });
  const reader = new CoreReader(socket);
  const terminal = `${route.coreId}/${route.address}`;
  const address = `${route.machineName}/${route.address}`;
  async function call(id: number, method: string, params: object) {
    signal.throwIfAborted();
    socket.write(frame(0, DATA, Buffer.from(request(id, method, params))));
    const reply = await reader.frame();
    if (reply?.channel !== 0 || reply.kind !== DATA)
      throw new CoreProtocolError("Missing core file reply.");
    signal.throwIfAborted();
    return readReply(reply.data, id);
  }
  async function matchingInstance(id: number) {
    const value = await call(id, "terminal.get", { terminal }).catch((error: unknown) => {
      if (
        error instanceof CoreRpcError &&
        typeof error.kind === "string" &&
        ["not_found", "finished", "unavailable", "machine_unknown"].includes(error.kind)
      )
        return;
      throw error;
    });
    if (
      typeof value === "object" &&
      value !== null &&
      "address" in value &&
      value.address === address &&
      "state" in value &&
      value.state === "live" &&
      "created_ms" in value &&
      value.created_ms === route.createdMs &&
      "pid" in value &&
      value.pid === route.pid
    )
      return {
        foreground: terminalForeground("foreground" in value ? value.foreground : undefined),
      };
  }
  try {
    socket.setTimeout(RPC_TIMEOUT_MS, () => socket.destroy());
    if ((await hello(socket, reader, true)) !== route.hostCoreId || !(await matchingInstance(2)))
      return;
    socket.setTimeout(0);
    const reply = await call(3, "terminal.put", { terminal, name, data: bytes.toString("base64") });
    if (
      typeof reply !== "object" ||
      reply === null ||
      !("bytes" in reply) ||
      reply.bytes !== bytes.length ||
      !("path" in reply) ||
      typeof reply.path !== "string"
    )
      throw new CoreProtocolError("Invalid core file reply.");
    socket.setTimeout(RPC_TIMEOUT_MS);
    const instance = await matchingInstance(4);
    if (instance) return { path: reply.path, ...instance };
  } finally {
    socket.destroy();
  }
}

/**
 * core 的终端目录（`terminal.list`）。`finished`：连已结束的终端一起列出（带退出码和结束时间），
 * 窗格据此显示「进程已退出 · 代码 N」；默认只列运行中的。
 */
export async function readCoreDirectory(
  path: string,
  signal?: AbortSignal,
  { finished = false }: { finished?: boolean } = {},
): Promise<{ coreId: string; coreName: string | null; directory: unknown }> {
  const socket = createConnection({
    path,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)])
      : AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  const reader = new CoreReader(socket);
  try {
    const { id: coreId, name: coreName } = await helloIdentity(socket, reader, false);
    socket.write(request(2, "terminal.list", finished ? { all: true } : {}) + "\n");
    return { coreId, coreName, directory: readReply(await reader.line(), 2) };
  } finally {
    socket.destroy();
  }
}

/** `machine.exec` 的一次运行结果：退出码、stdout 与 stderr 的原始字节（线上是 base64）。 */
export interface CoreMachineExecResult {
  code: number | null;
  timedOut: boolean;
  truncated: boolean;
  stdout: Buffer;
  stderr: Buffer;
}

export interface CoreMachineExecRequest {
  argv: readonly string[];
  cwd?: string | null;
  env?: Readonly<Record<string, string>>;
  /** 在另一台已连接机器上运行（`machine.name`）；省略时在本 core 上运行。 */
  on?: string;
  /** 秒；core 的默认 60，最多 600。 */
  timeoutSeconds?: number;
}

const EXEC_TIMEOUT_MS = 70_000;
const MAX_EXEC_STDOUT_BYTES = 8 * 1024 * 1024;

function decodeBase64(value: unknown): Buffer {
  if (typeof value !== "string") throw new CoreProtocolError("Invalid machine.exec reply.");
  const buffer = Buffer.from(value, "base64");
  if (buffer.length > MAX_EXEC_STDOUT_BYTES)
    throw new CoreProtocolError("machine.exec output exceeds limit.");
  return buffer;
}

/**
 * 在 core 本机或另一台已连接机器上跑一个程序（`machine.exec`）：不经终端、返回退出码和原始输出。
 * 远端仓库投影用它跑只读 git 和目录检查（SIGO-200）。核对过 core 身份才发送。
 */
export async function execCoreProgram(
  path: string,
  coreId: string,
  exec: CoreMachineExecRequest,
  signal: AbortSignal,
): Promise<CoreMachineExecResult> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(EXEC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(
      request(2, "machine.exec", {
        argv: [...exec.argv],
        ...(exec.cwd !== undefined && { cwd: exec.cwd }),
        ...(exec.env && { env: exec.env }),
        ...(exec.on && { on: exec.on }),
        ...(exec.timeoutSeconds !== undefined && { timeout: exec.timeoutSeconds }),
      }) + "\n",
    );
    const result: unknown = readReply(await reader.line(), 2);
    if (typeof result !== "object" || result === null || !("code" in result)) {
      throw new CoreProtocolError("Invalid machine.exec reply.");
    }
    const { code, stdout, stderr, timed_out, truncated } = result as Record<string, unknown>;
    if (code !== null && typeof code !== "number")
      throw new CoreProtocolError("Invalid machine.exec reply.");
    return {
      code: code ?? null,
      timedOut: timed_out === true,
      truncated: truncated === true,
      stdout: decodeBase64(stdout ?? ""),
      stderr: decodeBase64(stderr ?? ""),
    };
  } finally {
    socket.destroy();
  }
}

/** 单个终端的事实（`terminal.get`）；不存在时返回 undefined。 */
export async function readCoreTerminal(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
): Promise<unknown> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(request(2, "terminal.get", { terminal: address }) + "\n");
    try {
      return readReply(await reader.line(), 2);
    } catch (error) {
      if (error instanceof CoreRpcError && error.kind === "not_found") return undefined;
      throw error;
    }
  } finally {
    socket.destroy();
  }
}

/** 重新运行时沿用的启动参数，取自已结束终端的 `terminal.get`。 */
export interface CoreRunRequest {
  argv: readonly string[];
  cwd: string | null;
  /** core 明确拒绝启动时可在这个目录再试一次。null 由目标 core 选主目录。 */
  fallbackCwd?: string | null;
  name: string | null;
  labels: Readonly<Record<string, string>>;
  keep: boolean;
  /**
   * 在另一台已连接机器上起终端（SIGO-200）：给出 `machine.name`，core 返回
   * `machine/t7` 形式的地址。省略时在本 core 上起。
   */
  on?: string;
}

/**
 * 在 core 上起一个新终端（`terminal.run`，后台、无父终端、不往父终端写提示），返回新地址。
 * 名字被占用时去掉名字，或明确无法启动且给了备用目录时在备用目录重试。核对过 core 身份才发送。
 */
export async function runCoreTerminal(
  path: string,
  coreId: string,
  run: CoreRunRequest,
  signal: AbortSignal,
): Promise<string> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    const params = {
      argv: run.argv,
      cwd: run.cwd,
      labels: run.labels,
      keep: run.keep,
      no_parent: true,
      no_notify: true,
      ...(run.on && { on: run.on }),
    };
    let result: unknown;
    try {
      socket.write(request(2, "terminal.run", { ...params, name: run.name }) + "\n");
      result = readReply(await reader.line(), 2);
    } catch (error) {
      if (!(error instanceof CoreRpcError)) throw error;
      if (error.kind === "name_taken" && run.name)
        socket.write(request(3, "terminal.run", params) + "\n");
      else if (error.kind === "spawn_failed" && run.fallbackCwd !== undefined)
        socket.write(
          request(3, "terminal.run", { ...params, cwd: run.fallbackCwd, name: run.name }) + "\n",
        );
      else throw error;
      result = readReply(await reader.line(), 3);
    }
    if (
      typeof result !== "object" ||
      result === null ||
      !("address" in result) ||
      typeof result.address !== "string" ||
      !result.address
    )
      throw new CoreProtocolError("Invalid terminal run reply.");
    return result.address;
  } finally {
    socket.destroy();
  }
}

/**
 * 结束一个终端的程序并把它从目录里移除（`terminal.kill` 后 `terminal.rm`），不留下已结束的记录。
 * 终端已经不在时视为完成。核对过 core 身份才发送。
 */
export async function killCoreTerminal(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
): Promise<void> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    for (const [id, method] of [
      [2, "terminal.kill"],
      [3, "terminal.rm"],
    ] as const) {
      socket.write(request(id, method, { terminal: address }) + "\n");
      try {
        readReply(await reader.line(), id);
      } catch (error) {
        if (error instanceof CoreRpcError && error.kind === "not_found") return;
        throw error;
      }
    }
  } finally {
    socket.destroy();
  }
}

/**
 * 设置或清除终端的标签（`terminal.label`；`key=` 清除一个）。核对过 core 身份才发送。
 * 停放窗格时用它清掉 `herdr.space` / `herdr.tab`，免得 Herdr App、rodeo 按遗留标签把终端挂回来（SIGO-197）。
 */
export async function labelCoreTerminal(
  path: string,
  coreId: string,
  address: string,
  labels: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<void> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(request(2, "terminal.label", { terminal: address, labels }) + "\n");
    readReply(await reader.line(), 2);
  } finally {
    socket.destroy();
  }
}

/**
 * 终端当前屏幕的文字（`terminal.read`）；`lines` 大于 0 时连同屏幕之上这么多行历史一起读（主屏）。
 * 终端不存在时返回 undefined。
 */
export async function readCoreScreen(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
  lines = 0,
): Promise<string | undefined> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(request(2, "terminal.read", { terminal: address, lines }) + "\n");
    let result: unknown;
    try {
      result = readReply(await reader.line(), 2);
    } catch (error) {
      if (error instanceof CoreRpcError && error.kind === "not_found") return undefined;
      throw error;
    }
    if (typeof result !== "object" || result === null || !("text" in result))
      throw new CoreProtocolError("Invalid terminal read reply.");
    if (typeof result.text !== "string")
      throw new CoreProtocolError("Invalid terminal read reply.");
    return result.text;
  } finally {
    socket.destroy();
  }
}

/**
 * 输入调用的超时。`terminal.send` 粘贴后要等 core 判断这一轮是否开始（已上报状态的终端实测约 5 秒），
 * 比普通 RPC 长。
 */
const INPUT_TIMEOUT_MS = 10_000;

/** 终端不存在、已结束或暂时不能输入（Kept 终端等待替代 shell）时，输入调用以它失败。 */
export class CoreInputUnavailable extends Error {}

/**
 * 不经 viewer 直接向终端输入：`terminal.keys` 按命名按键，`terminal.send` 粘贴文本后回车
 * （`force`：程序处于 blocked 时也送达，由程序自己的对话框接收）。核对过 core 身份才发送。
 */
export async function sendCoreInput(
  path: string,
  coreId: string,
  address: string,
  input: { keys: readonly string[] } | { text: string },
  signal: AbortSignal,
): Promise<void> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(INPUT_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(
      ("keys" in input
        ? request(2, "terminal.keys", { terminal: address, keys: input.keys })
        : request(2, "terminal.send", {
            terminal: address,
            text: input.text,
            force: true,
            wait: false,
          })) + "\n",
    );
    try {
      readReply(await reader.line(), 2);
    } catch (error) {
      if (
        error instanceof CoreRpcError &&
        (error.kind === "not_found" || error.kind === "finished" || error.kind === "unavailable")
      )
        throw new CoreInputUnavailable();
      throw error;
    }
  } finally {
    socket.destroy();
  }
}

/** `events.subscribe` 的线上消息：首帧快照，之后是事件、落后时的新快照。 */
export type CoreSubscriptionMessage =
  | { kind: "snapshot"; seq: number; terminals: unknown }
  | { kind: "event"; seq: number; type: string; terminal: string; data: unknown };

/** 心跳每 15 秒一次；超过这个时间没有任何消息就当连接已断。 */
const SUBSCRIPTION_IDLE_MS = 45_000;

/**
 * 订阅 core 的事实变化（plain 模式）。先返回 core 身份；`messages` 首帧是快照，`missed` 也作为新快照交出，
 * 调用方按 seq 丢弃快照之前的事件。连接断开或超时时生成器抛错。
 * `docs` 只订阅这些共享文档（可带 `*` 前缀），只关心文档时终端快照是空的。
 */
export async function subscribeCore(
  path: string,
  signal: AbortSignal,
  { docs }: { docs?: readonly string[] } = {},
): Promise<{
  coreId: string;
  messages: AsyncGenerator<CoreSubscriptionMessage>;
  /** 主动关闭订阅：清掉心跳定时器并销毁连接；可以重复调用。 */
  close(): void;
}> {
  const socket = createConnection({ path, signal });
  const reader = new CoreReader(socket);
  let idle = setTimeout(
    () => socket.destroy(new Error("Core subscription timed out.")),
    RPC_TIMEOUT_MS,
  );
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    socket.destroy();
  }
  function touch() {
    clearTimeout(idle);
    idle = setTimeout(
      () => socket.destroy(new Error("Core subscription timed out.")),
      SUBSCRIPTION_IDLE_MS,
    );
  }
  let coreId: string;
  let first: CoreSubscriptionMessage;
  try {
    coreId = await hello(socket, reader, false);
    socket.write(request(2, "events.subscribe", docs?.length ? { docs: [...docs] } : {}) + "\n");
    first = readSnapshot(readReply(await reader.line(), 2));
    touch();
  } catch (error) {
    close();
    throw error;
  }
  async function* messages(): AsyncGenerator<CoreSubscriptionMessage> {
    try {
      yield first;
      while (true) {
        const line = await reader.line();
        touch();
        const message: unknown = JSON.parse(line.toString());
        if (typeof message !== "object" || message === null || !("method" in message)) {
          throw new CoreProtocolError("Invalid core notification.");
        }
        const params = "params" in message ? message.params : undefined;
        if (message.method === "missed") yield readSnapshot(params);
        else if (message.method === "event") yield readEvent(params);
        else if (message.method !== "heartbeat")
          throw new CoreProtocolError("Unknown core notification.");
      }
    } finally {
      close();
    }
  }
  return { coreId, messages: messages(), close };
}

function readSeq(value: unknown): number {
  if (typeof value !== "object" || value === null || !("seq" in value)) {
    throw new CoreProtocolError("Missing core event sequence.");
  }
  const { seq } = value;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) {
    throw new CoreProtocolError("Invalid core event sequence.");
  }
  return seq;
}

function readSnapshot(value: unknown): CoreSubscriptionMessage {
  const seq = readSeq(value);
  if (typeof value !== "object" || value === null || !("terminals" in value)) {
    throw new CoreProtocolError("Missing core snapshot.");
  }
  return { kind: "snapshot", seq, terminals: value.terminals };
}

function readEvent(value: unknown): CoreSubscriptionMessage {
  const seq = readSeq(value);
  if (
    typeof value !== "object" ||
    value === null ||
    !("type" in value) ||
    typeof value.type !== "string"
  ) {
    throw new CoreProtocolError("Invalid core event.");
  }
  const terminal = "terminal" in value && typeof value.terminal === "string" ? value.terminal : "";
  return {
    kind: "event",
    seq,
    type: value.type,
    terminal,
    data: "data" in value ? value.data : undefined,
  };
}

export async function callCoreDocument(
  path: string,
  coreId: string,
  method: "doc.get" | "doc.set",
  params:
    | { name: string; on?: string }
    | { name: string; version: number; value: object; on?: string },
  signal: AbortSignal,
): Promise<
  | {
      readonly kind: "result";
      readonly value: unknown;
    }
  | {
      readonly kind: "conflict";
      readonly value?: never;
    }
> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(request(2, method, params) + "\n");
    try {
      return {
        kind: "result",
        value: readReply(await reader.line(), 2),
      } as const;
    } catch (error) {
      if (method === "doc.set" && error instanceof CoreRpcError && error.kind === "conflict")
        return { kind: "conflict" } as const;
      throw error;
    }
  } finally {
    socket.destroy();
  }
}

/**
 * 订阅一个共享文档的变化：首次订阅和 core 补发快照（`missed`）时先给一次通知，让调用方补读；
 * 之后每收到这个文档的 `doc` 事件再通知一次。事件只带版本，不带文档内容，调用方自己 `doc.get`。
 * 连接断开或超时时生成器抛错，由调用方重连。
 */
export async function* watchCoreDocument(
  path: string,
  coreId: string,
  name: string,
  signal: AbortSignal,
): AsyncGenerator<void> {
  const subscription = await subscribeCore(path, signal, { docs: [name] });
  if (subscription.coreId !== coreId) {
    subscription.close();
    throw new CoreIdentityChangedError();
  }
  try {
    for await (const message of subscription.messages) {
      if (message.kind === "snapshot" || message.type === "doc") yield;
    }
  } finally {
    // 调用方提前放弃（stream 被取消、window 关闭）时也放掉 socket；生成器 finally 之外再兜一次。
    subscription.close();
  }
}

export type CoreObserveEvent =
  | { kind: "resize"; cols: number; rows: number }
  | { kind: "data"; data: Uint8Array };

/** PTY 尺寸：列数和行数。 */
export type Grid = { cols: number; rows: number };
export type ViewerCommand = { kind: "data"; data: Uint8Array } | ({ kind: "resize" } & Grid);
export type SendViewerCommand = (command: ViewerCommand) => boolean;

export interface CoreAttachedInstance {
  pid: number;
  createdMs: number;
}

/** 观察的附加选项。`history`：attach 时请 core 在首画前先重放的主屏历史行数（SIGO-287，本地 VT 用）。 */
export interface CoreObserveOptions {
  readonly history?: number;
}

export function observeCore(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
  onInstance?: (instance: CoreAttachedInstance) => void,
  options: CoreObserveOptions = {},
): AsyncGenerator<CoreObserveEvent> {
  return readViewer(path, coreId, address, signal, undefined, onInstance, options.history);
}

export async function openActiveCore(
  path: string,
  coreId: string,
  address: string,
  grid: Grid,
  signal: AbortSignal,
): Promise<{
  send: SendViewerCommand;
  closed: Promise<void | undefined>;
}> {
  let send: SendViewerCommand | undefined;
  const viewer = readViewer(path, coreId, address, signal, {
    grid,
    onReady: (write) => {
      send = write;
    },
  });
  const first = await viewer.next();
  if (first.done || !send) throw new CoreProtocolError("Active viewer closed before attach.");

  // 画面仍由查看流转发。读取 active 流以归还 credit 并检测关闭。
  const closed = (async () => {
    while (!(await viewer.next()).done) {
      if (signal.aborted) {
        await viewer.return(undefined);
        break;
      }
    }
  })().catch(() => undefined);
  return { send, closed };
}

/**
 * 远端 / 旧 core 的观察流靠轮询终端事实跟踪尺寸；未变化时退到 3 秒一次。
 * 每次 `terminal.get` 新建一条到本机 core 的连接，机器目标还要多一层 ssh 往返；没有在已 framed 的
 * attach 连接上复用 RPC，避免把普通 JSON 回复混进画面帧流。上限是每个观察终端每 3 秒一次、
 * 单次最多 3 秒 RPC 超时，画面流一结束就 abort。
 */
const GRID_POLL_MS = 1000;
const GRID_POLL_MAX_MS = 3000;

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/** 合并两条观察事件流：谁先来就先交出去；结束时收掉另一条。 */
async function* mergeObserve(
  frames: AsyncGenerator<CoreObserveEvent>,
  grids: AsyncGenerator<CoreObserveEvent>,
): AsyncGenerator<CoreObserveEvent> {
  let nextFrame = frames.next();
  let nextGrid = grids.next();
  const tagged = <Side extends "frames" | "grids">(
    side: Side,
    value: Promise<IteratorResult<CoreObserveEvent>>,
  ) => value.then((result) => ({ side, result }));
  try {
    while (true) {
      const ready = await Promise.race([tagged("frames", nextFrame), tagged("grids", nextGrid)]);
      if (ready.result.done) return;
      yield ready.result.value;
      if (ready.side === "frames") nextFrame = frames.next();
      else nextGrid = grids.next();
    }
  } finally {
    await frames.return?.(undefined).catch(() => undefined);
    await grids.return?.(undefined).catch(() => undefined);
  }
}

async function* readViewer(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
  active?: { grid: Grid; onReady: (send: SendViewerCommand) => void },
  onInstance?: (instance: CoreAttachedInstance) => void,
  history?: number,
): AsyncGenerator<CoreObserveEvent> {
  const socket = createConnection({ path, signal });
  const reader = new CoreReader(socket);
  const timeout = setTimeout(
    () => socket.destroy(new Error("Core attach timed out.")),
    RPC_TIMEOUT_MS,
  );
  try {
    // 在实际 attach 的同一条连接上核对身份，防止目录查询后 socket 被替换。
    if ((await hello(socket, reader, true)) !== coreId) return;
    socket.write(
      frame(
        0,
        DATA,
        Buffer.from(
          request(2, "terminal.attach", {
            terminal: address,
            ...(active?.grid ?? { cols: 80, rows: 24 }),
            observe: !active,
            resize_notifications: !active,
            ...(!active && history && { history }),
          }),
        ),
      ),
    );
    const reply = await reader.frame();
    if (!reply || reply.channel !== 0 || reply.kind !== DATA) {
      throw new CoreProtocolError("Missing core attach reply.");
    }
    let result: unknown;
    try {
      result = readReply(reply.data, 2);
    } catch (error) {
      if (
        error instanceof CoreRpcError &&
        (error.kind === "not_found" || error.kind === "finished" || error.kind === "unavailable")
      )
        return;
      throw error;
    }
    if (
      typeof result !== "object" ||
      result === null ||
      !("channel" in result) ||
      typeof result.channel !== "number" ||
      !Number.isInteger(result.channel) ||
      result.channel < 1 ||
      result.channel > 0xffffffff ||
      !("terminal" in result) ||
      typeof result.terminal !== "object" ||
      result.terminal === null ||
      !("address" in result.terminal)
    ) {
      throw new CoreProtocolError("Unsupported core attach response.");
    }

    if (result.terminal.address !== address) return;
    const terminal = result.terminal;
    if (
      onInstance &&
      "pid" in terminal &&
      typeof terminal.pid === "number" &&
      Number.isSafeInteger(terminal.pid) &&
      terminal.pid > 0 &&
      "created_ms" in terminal &&
      typeof terminal.created_ms === "number" &&
      Number.isSafeInteger(terminal.created_ms) &&
      terminal.created_ms >= 0
    )
      onInstance({ pid: terminal.pid, createdMs: terminal.created_ms });
    const channel = result.channel;
    const reported = (grid: Grid | undefined): grid is Grid =>
      grid !== undefined && grid.cols > 0 && grid.rows > 0;
    const attachedGrid =
      "cols" in result.terminal &&
      "rows" in result.terminal &&
      typeof result.terminal.cols === "number" &&
      typeof result.terminal.rows === "number"
        ? { cols: result.terminal.cols, rows: result.terminal.rows }
        : undefined;
    // 旧 core 和经 `hc machine` 转发的远端核心不理解 resize 通知（`resize_notifications: false`）；
    // core 文档要求观察方自己跟踪尺寸，这里按周期读终端事实，变化时补一条 resize（SIGO-200）。
    const tracksGrid =
      !active && (!("resize_notifications" in result) || result.resize_notifications !== true);
    let hasGrid = false;
    let lastGrid: Grid | undefined;
    if (tracksGrid && reported(attachedGrid)) {
      clearTimeout(timeout);
      hasGrid = true;
      lastGrid = attachedGrid;
      yield { kind: "resize", cols: attachedGrid.cols, rows: attachedGrid.rows };
    }
    active?.onReady((command) => {
      if (signal.aborted || !socket.writable || socket.writableLength > 65536) return false;
      if (command.kind === "data") {
        socket.write(frame(channel, DATA, Buffer.from(command.data)));
      } else {
        // 接管后本端行列已经应用，回给 core 的同时记下来，避免下一次轮询再报一遍旧尺寸。
        lastGrid = { cols: command.cols, rows: command.rows };
        const size = Buffer.allocUnsafe(4);
        size.writeUInt16LE(command.cols);
        size.writeUInt16LE(command.rows, 2);
        socket.write(frame(channel, RESIZE, size));
      }
      return true;
    });

    const pollAbort = new AbortController();
    const pollSignal = AbortSignal.any([signal, pollAbort.signal]);
    async function* frames(): AsyncGenerator<CoreObserveEvent> {
      try {
        yield* frameEvents();
      } finally {
        // 画面流先结束（终端关闭、连接断开）时不用等下一次轮询或 terminal.get 超时。
        pollAbort.abort();
      }
    }

    async function* frameEvents(): AsyncGenerator<CoreObserveEvent> {
      for (let message = await reader.frame(); message; message = await reader.frame()) {
        if (message.channel !== channel) throw new CoreProtocolError("Unexpected core channel.");
        if (message.kind === CLOSE) return;
        if (message.kind === RESIZE && message.data.length === 4) {
          const cols = message.data.readUInt16LE(0);
          const rows = message.data.readUInt16LE(2);
          if (!cols || !rows) throw new CoreProtocolError("Invalid core grid.");
          clearTimeout(timeout);
          hasGrid = true;
          lastGrid = { cols, rows };
          yield { kind: "resize", cols, rows };
        } else if (message.kind === DATA && (active || hasGrid)) {
          clearTimeout(timeout);
          yield { kind: "data", data: message.data };
          // 下游接收这一帧后才归还 credit，限制慢连接的缓存。
          if (message.data.length && !socket.destroyed) {
            const credit = Buffer.allocUnsafe(4);
            credit.writeUInt32LE(message.data.length);
            socket.write(frame(channel, CREDIT, credit));
          }
        } else {
          throw new CoreProtocolError("Unsupported core viewer frame.");
        }
      }
    }

    async function* pollGrids(): AsyncGenerator<CoreObserveEvent> {
      let delay = GRID_POLL_MS;
      try {
        while (!pollSignal.aborted) {
          await waitFor(delay, pollSignal);
          if (pollSignal.aborted) return;
          let facts: unknown;
          try {
            facts = await readCoreTerminal(path, coreId, address, pollSignal);
          } catch {
            if (pollSignal.aborted) return;
            delay = Math.min(delay * 2, GRID_POLL_MAX_MS);
            continue;
          }
          if (
            typeof facts !== "object" ||
            facts === null ||
            !("cols" in facts) ||
            !("rows" in facts)
          ) {
            delay = Math.min(delay * 2, GRID_POLL_MAX_MS);
            continue;
          }
          const cols = facts.cols;
          const rows = facts.rows;
          if (typeof cols !== "number" || typeof rows !== "number" || cols < 1 || rows < 1) {
            delay = Math.min(delay * 2, GRID_POLL_MAX_MS);
            continue;
          }
          if (lastGrid?.cols === cols && lastGrid.rows === rows) {
            // 没变就退到 3 秒一次，少给机器目标加 ssh 往返。
            delay = Math.min(delay * 2, GRID_POLL_MAX_MS);
            continue;
          }
          delay = GRID_POLL_MS;
          lastGrid = { cols, rows };
          hasGrid = true;
          yield { kind: "resize", cols, rows };
        }
      } finally {
        pollAbort.abort();
      }
    }

    if (!tracksGrid) {
      yield* frames();
      return;
    }
    yield* mergeObserve(frames(), pollGrids());
  } finally {
    clearTimeout(timeout);
    socket.destroy();
  }
}
