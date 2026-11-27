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

import { desktopWorkbench } from "./desktop-workbench.ts";
import { loadDeviceKey, signChallenge } from "./device-key.ts";
import { desktopComputer, remoteEnvironment, type RemoteEnvironment } from "./relay-route.ts";
import { remoteConnection } from "./remote-connection.ts";

export const connection = remoteEnvironment && remoteConnection(remoteEnvironment);

function remoteFetch(remote: RemoteEnvironment): typeof fetch {
  const transport = import("./relay-api.ts").then(({ createRelayFetch }) =>
    createRelayFetch(remote, connection ?? remoteConnection(remote)),
  );
  return async (input, init) => (await transport)(input, init);
}

/**
 * 桌面经主进程打开账号下的某台电脑：`/api/x` 改写成 `/api/computers/<环境 id>/x`，主进程补持钥证明并经中继转发；
 * 指向本机时主进程按本机接口处理。
 */
function desktopComputerFetch(environmentId: string): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    url.pathname = url.pathname.replace(/^\/api\//, `/api/computers/${environmentId}/`);
    return fetch(new Request(url, request));
  };
}

/** 当前页面这台电脑的环境接口：Web 经中继，桌面主区看另一台电脑时经主进程，否则是本机。 */
export const api: KyInstance = ky.create({
  retry: 0,
  ...(remoteEnvironment && { fetch: remoteFetch(remoteEnvironment) }),
  ...(desktopComputer && { fetch: desktopComputerFetch(desktopComputer) }),
});

const computerApis = new Map<string, KyInstance>();

/**
 * 某台电脑的环境接口（侧栏按电脑汇总时用）。桌面上每台电脑（含本机）都经主进程的 `/api/computers/<id>`；
 * Web 一页只打开一台电脑，就是 `api`。
 */
export function computerApi(environmentId: string): KyInstance {
  if (!desktopWorkbench) return api;
  let client = computerApis.get(environmentId);
  if (!client) {
    client = ky.create({ retry: 0, fetch: desktopComputerFetch(environmentId) });
    computerApis.set(environmentId, client);
  }
  return client;
}

export async function proveDevice(
  purpose: ProofPurpose,
  key: CryptoKeyPair,
  signal?: AbortSignal,
  /** `grant` 用途必须带设备承诺（见 `commitGrant`）。 */
  commitment?: string,
) {
  const reply = await api
    .post("/api/challenge", {
      json: { purpose, ...(commitment && { commitment }) },
      ...(signal && { signal }),
    })
    .json();
  const { challenge } = challengeResponseSchema.parse(reply);
  return signChallenge(key, purpose, challenge);
}

export async function workbenchProof(
  purpose: "layout-read" | "layout-edit" | "observe" | "inbox",
  signal?: AbortSignal,
) {
  if (desktopWorkbench) return {};
  const key = await loadDeviceKey();
  if (!key) throw new Error("Missing device key.");
  return proveDevice(purpose, key, signal);
}

/** 重新运行已退出的程序：环境起新终端并让布局里的窗格改显示它，返回新终端地址。 */
export async function rerunTerminal(reference: TerminalReference, signal?: AbortSignal) {
  const proof = await workbenchProof("layout-edit", signal);
  const reply = await api
    .post("/api/terminal/rerun", { json: { ...proof, reference }, ...(signal && { signal }) })
    .json();
  return terminalRerunReceiptSchema.parse(reply).address;
}

export async function* terminalEvents(reference: TerminalReference, signal: AbortSignal) {
  const proof = await workbenchProof("observe", signal);
  const response = await api.post("/api/observe", {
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
  version: ControlVersion,
  grid: TerminalGrid,
  signal: AbortSignal,
) {
  const reply = await api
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
  version: ControlVersion & ControlReceipt,
  command: TerminalCommand,
  signal: AbortSignal,
) {
  return api.post("/api/terminal/input", {
    json: {
      streamId: version.streamId,
      generation: version.generation,
      receipt: version.receipt,
      command,
    },
    signal,
  });
}
