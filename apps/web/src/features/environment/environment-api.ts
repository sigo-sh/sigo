import { challengeResponseSchema, type ProofPurpose } from "@sigo/access/contract";
import {
  controlReceiptSchema,
  readTerminalEvents,
  terminalControlEventSchema,
  terminalHistoryReplySchema,
  terminalRerunReceiptSchema,
  type ControlReceipt,
  type ControlVersion,
  type TerminalCommand,
  type TerminalGrid,
  type TerminalReference,
} from "@sigo/terminals/contract";
import ky, { type KyInstance } from "ky";

import { loadDeviceKey, signChallenge } from "./device-key.ts";
import { remoteConnection, type RelayAccount, type RemoteConnection } from "./remote-connection.ts";
import { observeOnChannel } from "./terminal-observation-channel.ts";

/**
 * 工作台要打开的那台电脑，以及怎么连过去（ADR-0014）：
 * - `local`：本机，经同源 `/api` 连本机 Companion，以本机主人身份，不带设备证明。本机浏览器凭 cookie 直连
 *   loopback；桌面窗口的同源请求由工作台协议（`sigo-local://`）转给 Companion，Host 不参与；
 * - `relay`：经所选服务的中继，以受信设备身份；账号材料由 `account` 提供（浏览器直接请求账号服务，
 *   桌面由主进程代办，SIGO-167）。
 * 由路由参数和 router context 求出，不从地址栏读常量。
 */
export type EnvironmentTarget =
  | { readonly via: "local"; readonly environmentId: string }
  | {
      readonly via: "relay";
      readonly service: URL;
      readonly environmentId: string;
      readonly account: RelayAccount;
    };

/** 一台电脑的环境接口与经中继时的连接材料；同一目标共用一份（会话、隧道材料都按目标缓存）。 */
export interface EnvironmentClient {
  readonly target: EnvironmentTarget;
  readonly api: KyInstance;
  /** 经中继时账号给出的环境公钥与 JWT；本机不需要，为 undefined。 */
  readonly connection: RemoteConnection | undefined;
  /** 设备钥在 IndexedDB 里的范围：不同服务、不同环境看到的是不同的设备公钥。 */
  readonly keyScope: string;
}

/** 浏览器经中继的 fetch：每个 `/api/*` 请求开一条端到端加密隧道（relay-api 懒加载）。 */
function relayFetch(
  remote: { service: URL; environmentId: string },
  connection: RemoteConnection,
): typeof fetch {
  const transport = import("./relay-api.ts").then(({ createRelayFetch }) =>
    createRelayFetch(remote, connection),
  );
  return async (input, init) => (await transport)(input, init);
}

/** 目标的身份：同一台服务上的同一台电脑共用一份接口和会话。 */
export function environmentKey(target: EnvironmentTarget): string {
  if (target.via === "local") return `local:${target.environmentId}`;
  return `browser:${target.service.origin}:${target.environmentId}`;
}

function createClient(target: EnvironmentTarget): EnvironmentClient {
  // 本机：同源 `/api`（本机浏览器的 cookie 由浏览器带上，桌面由工作台协议转发）；不用设备钥。
  if (target.via === "local")
    return { target, api: ky.create({ retry: 0 }), connection: undefined, keyScope: "local" };
  const connection = remoteConnection(target, target.account);
  return {
    target,
    api: ky.create({ retry: 0, fetch: relayFetch(target, connection) }),
    connection,
    keyScope: `device:${target.service.origin}:${target.environmentId}`,
  };
}

const clients = new Map<string, EnvironmentClient>();

/** 某台电脑的环境接口；应用内在电脑之间导航时各自保留，不整页重载。 */
export function environmentClient(target: EnvironmentTarget): EnvironmentClient {
  const key = environmentKey(target);
  let client = clients.get(key);
  if (!client) {
    client = createClient(target);
    clients.set(key, client);
  }
  return client;
}

/** 求其他电脑接口所需的工作台信息（`Workbench` 满足它）。 */
export interface ComputerScope {
  /** 主区这台电脑的接口。 */
  readonly client: EnvironmentClient;
  /** 本机环境连接下本机的环境 id。 */
  readonly localEnvironmentId: string | undefined;
  /** 经中继打开其他电脑的服务：浏览器所选的服务，桌面是所配的账号服务。 */
  readonly service: URL | undefined;
  /** 经中继打开其他电脑时账号材料从哪来；没有服务时为 undefined。 */
  readonly relayAccount: RelayAccount | undefined;
}

/**
 * 侧栏按电脑汇总时某台电脑的接口：本机走同源 `/api`（桌面与本机浏览器同一种），账号下其他电脑一律经
 * Web 的中继客户端（ADR-0014，桌面与本机浏览器同一套）。托管 Web 一页只打开一台电脑，就是主区那台。
 */
export function computerClient(scope: ComputerScope, environmentId: string): EnvironmentClient {
  const current = scope.client;
  if (environmentId === current.target.environmentId) return current;
  if (environmentId === scope.localEnvironmentId)
    return environmentClient({ via: "local", environmentId });
  if (scope.localEnvironmentId !== undefined && scope.service && scope.relayAccount)
    return environmentClient({
      via: "relay",
      service: scope.service,
      environmentId,
      account: scope.relayAccount,
    });
  return current;
}

export async function proveDevice(
  client: EnvironmentClient,
  purpose: ProofPurpose,
  key: CryptoKeyPair,
  signal?: AbortSignal,
  /** `grant` 用途必须带设备承诺（见 `commitGrant`）。 */
  commitment?: string,
) {
  const reply = await client.api
    .post("/api/challenge", {
      json: { purpose, ...(commitment && { commitment }) },
      ...(signal && { signal }),
    })
    .json();
  const { challenge } = challengeResponseSchema.parse(reply);
  return signChallenge(key, purpose, challenge);
}

/** 工作台请求的持钥证明：本机主人不需要，经中继用本设备在这台电脑上的密钥签。 */
export async function workbenchProof(
  client: EnvironmentClient,
  purpose: "layout-read" | "layout-edit" | "observe" | "inbox",
  signal?: AbortSignal,
) {
  if (client.target.via !== "relay") return {};
  const key = await loadDeviceKey(client.keyScope);
  if (!key) throw new Error("Missing device key.");
  return proveDevice(client, purpose, key, signal);
}

/** 重新运行已退出的程序：环境起新终端并让布局里的窗格改显示它，返回新终端地址。 */
export async function rerunTerminal(
  client: EnvironmentClient,
  reference: TerminalReference,
  signal?: AbortSignal,
) {
  const proof = await workbenchProof(client, "layout-edit", signal);
  const reply = await client.api
    .post("/api/terminal/rerun", { json: { ...proof, reference }, ...(signal && { signal }) })
    .json();
  return terminalRerunReceiptSchema.parse(reply).address;
}

/**
 * 补拉更早历史（SIGO-287）：core 读出的屏幕之上 `lines` 行历史加当前屏幕的纯文本（最旧在前）。
 * 本地 VT 的历史到顶后用，按内容与本地历史对齐（earlier-history.ts）。
 */
export async function readEarlierHistory(
  client: EnvironmentClient,
  reference: TerminalReference,
  lines: number,
  signal?: AbortSignal,
): Promise<string> {
  const proof = await workbenchProof(client, "observe", signal);
  const reply = await client.api
    .post("/api/terminal/history", {
      json: { ...proof, reference, lines },
      timeout: 30_000,
      ...(signal && { signal }),
    })
    .json();
  return terminalHistoryReplySchema.parse(reply).text;
}

/**
 * 终端事件流。`output: false`：只要尺寸与控制事件，不要终端输出——画面由桌面终端 Host 直接从 core 取
 * （SIGO-179），输出字节不经 Companion 回复、也就不经桌面主进程。
 */
export async function* terminalEvents(
  client: EnvironmentClient,
  reference: TerminalReference,
  signal: AbortSignal,
  workspace = false,
  { output = true }: { output?: boolean } = {},
) {
  if (workspace && client.target.via === "local") {
    yield* observeOnChannel(client.api, reference, signal, output);
    return;
  }
  const proof = await workbenchProof(client, "observe", signal);
  const response = await client.api.post("/api/observe", {
    json: {
      ...proof,
      reference,
      ...(workspace && { background: true }),
      ...(!output && { output }),
    },
    signal,
  });
  if (!response.body) throw new Error("Missing terminal stream.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  async function* chunks() {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  yield* readTerminalEvents(chunks());
}

export async function setTerminalVisibility(
  client: EnvironmentClient,
  streamId: string,
  revision: number,
  visible: boolean,
  signal: AbortSignal,
) {
  const result = await client.api
    .post("/api/terminal/visibility", { json: { streamId, revision, visible }, signal })
    .json();
  return terminalControlEventSchema.parse(result);
}

/**
 * 接管。`delegated`（SIGO-180）：输入与尺寸由桌面终端 Host 执行，Companion 只仲裁（只在本机工作台用）。
 */
export async function takeTerminalControl(
  client: EnvironmentClient,
  version: ControlVersion,
  grid: TerminalGrid,
  signal: AbortSignal,
  { delegated = false }: { delegated?: boolean } = {},
) {
  const reply = await client.api
    .post("/api/terminal/control", {
      json: {
        streamId: version.streamId,
        generation: version.generation,
        grid,
        ...(delegated && { delegated }),
      },
      signal,
    })
    .json();
  return controlReceiptSchema.parse(reply);
}

/** 委托接管期间经 Sigo 的输入（SIGO-180）：只让 Companion 更新接管记录，字节已由终端 Host 写出。 */
export async function noteTerminalActivity(
  client: EnvironmentClient,
  version: ControlVersion & ControlReceipt,
  signal: AbortSignal,
): Promise<void> {
  await client.api.post("/api/terminal/activity", {
    json: { streamId: version.streamId, generation: version.generation, receipt: version.receipt },
    signal,
  });
}

export function sendTerminalCommand(
  client: EnvironmentClient,
  version: ControlVersion & ControlReceipt,
  command: TerminalCommand,
  signal: AbortSignal,
) {
  return client.api.post("/api/terminal/input", {
    json: {
      streamId: version.streamId,
      generation: version.generation,
      receipt: version.receipt,
      command,
    },
    signal,
  });
}
