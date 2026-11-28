import { challengeResponseSchema, type ProofPurpose } from "@sigo/access/contract";
import {
  controlReceiptSchema,
  readTerminalEvents,
  terminalRerunReceiptSchema,
  type ControlReceipt,
  type ControlVersion,
  type TerminalCommand,
  type TerminalGrid,
  type TerminalReference,
} from "@sigo/terminals/contract";
import ky, { type KyInstance } from "ky";

import { loadDeviceKey, signChallenge } from "./device-key.ts";
import { remoteConnection, type RemoteConnection } from "./remote-connection.ts";

/**
 * 工作台要打开的那台电脑，以及怎么连过去（ADR-0014）：
 * - `host`：桌面经主进程（本机和账号下其他电脑都按真实环境 id 寻址）；
 * - `local`：本机浏览器经同源 `/api` 直连本机 Companion，以本机主人身份（cookie），不带设备证明；
 * - `relay`：经所选服务的中继，以受信设备身份。
 * 由路由参数和 router context 求出，不从地址栏读常量。
 */
export type EnvironmentTarget =
  | { readonly via: "host"; readonly environmentId: string }
  | { readonly via: "local"; readonly environmentId: string }
  | { readonly via: "relay"; readonly service: URL; readonly environmentId: string };

/** 一台电脑的环境接口与经中继时的连接材料；同一目标共用一份（会话、隧道材料都按目标缓存）。 */
export interface EnvironmentClient {
  readonly target: EnvironmentTarget;
  readonly api: KyInstance;
  /** 经中继时账号给出的环境公钥与 JWT；桌面由主进程持钥、本机直连不需要，为 undefined。 */
  readonly connection: RemoteConnection | undefined;
  /** 设备钥在 IndexedDB 里的范围：不同服务、不同环境看到的是不同的设备公钥。 */
  readonly keyScope: string;
}

/**
 * 桌面经主进程打开某台电脑：`/api/x` 改写成 `/api/computers/<环境 id>/x`，主进程补持钥证明并经中继转发；
 * 指向本机时主进程按本机接口处理（渲染进程不用分辨哪台是自己）。
 */
function desktopComputerFetch(environmentId: string): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    url.pathname = url.pathname.replace(/^\/api\//, `/api/computers/${environmentId}/`);
    return fetch(new Request(url, request));
  };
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
  if (target.via === "host") return `desktop:${target.environmentId}`;
  if (target.via === "local") return `local:${target.environmentId}`;
  return `browser:${target.service.origin}:${target.environmentId}`;
}

function createClient(target: EnvironmentTarget): EnvironmentClient {
  if (target.via === "host")
    return {
      target,
      api: ky.create({ retry: 0, fetch: desktopComputerFetch(target.environmentId) }),
      connection: undefined,
      keyScope: "device",
    };
  // 本机浏览器：同源 `/api`，本机主人 cookie 由浏览器自动带上；不用设备钥。
  if (target.via === "local")
    return { target, api: ky.create({ retry: 0 }), connection: undefined, keyScope: "local" };
  const connection = remoteConnection(target);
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
  /** 浏览器所选的 Sigo 服务；桌面为 undefined。 */
  readonly service: URL | undefined;
}

/**
 * 侧栏按电脑汇总时某台电脑的接口：桌面上每台电脑（含本机）都经主进程按 id 寻址；本机浏览器的本机走同源 `/api`，
 * 账号下其他电脑经所选服务的中继（ADR-0014）。托管 Web 一页只打开一台电脑，就是主区那台。
 */
export function computerClient(scope: ComputerScope, environmentId: string): EnvironmentClient {
  const current = scope.client;
  if (current.target.via === "host") return environmentClient({ via: "host", environmentId });
  if (environmentId === current.target.environmentId) return current;
  if (environmentId === scope.localEnvironmentId)
    return environmentClient({ via: "local", environmentId });
  if (scope.localEnvironmentId !== undefined && scope.service)
    return environmentClient({ via: "relay", service: scope.service, environmentId });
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

/** 工作台请求的持钥证明：桌面由主进程补，本机主人不需要，经中继用本设备在这台电脑上的密钥签。 */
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

export async function* terminalEvents(
  client: EnvironmentClient,
  reference: TerminalReference,
  signal: AbortSignal,
) {
  const proof = await workbenchProof(client, "observe", signal);
  const response = await client.api.post("/api/observe", {
    json: { ...proof, reference },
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

export async function takeTerminalControl(
  client: EnvironmentClient,
  version: ControlVersion,
  grid: TerminalGrid,
  signal: AbortSignal,
) {
  const reply = await client.api
    .post("/api/terminal/control", {
      json: {
        streamId: version.streamId,
        generation: version.generation,
        grid,
      },
      signal,
    })
    .json();
  return controlReceiptSchema.parse(reply);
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
