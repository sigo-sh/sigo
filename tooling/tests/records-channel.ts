import type { Page } from "@playwright/test";
import { openRecordsThroughRelay } from "@sigo/relay/client";

import {
  decodeDownstreamRecord,
  encodeTerminalRecords,
  terminalDirectorySchema,
  TERMINAL_RECORDS_PATH,
  TERMINAL_RECORDS_PROTOCOL,
  TerminalRecordReader,
  type ControlRecord,
  type DownstreamRecord,
  type TerminalReference,
  type UpstreamRecord,
} from "../../contexts/terminals/src/contract.ts";
import { proveDevice, type EnvironmentTarget, type TestDevice } from "./environment-client.ts";

// Node 侧的终端数据通道客户端（ADR-0028，`/api/terminal/records`）：验收里扮演「另一个查看者」，
// 经真实 Companion 挂终端、接管、输入（SIGO-295 起接管只走这条通道）。

export interface RecordsChannel {
  records: DownstreamRecord[];
  send(...upstream: UpstreamRecord[]): void;
  /** 某个挂载收到的终端字节。 */
  output(mountId: number): Buffer;
  /** 等某个挂载的某次接管回执。 */
  control(mountId: number, takeId: number, timeout?: number): Promise<ControlRecord>;
  close(): void;
}

/** 记录收发的公共部分：传输只管字节，记录的编解码与等回执在这里。 */
function recordsClient(transport: {
  send(bytes: Uint8Array): void;
  close(): void;
}): RecordsChannel & { receive(bytes: Uint8Array): void } {
  const reader = new TerminalRecordReader(decodeDownstreamRecord);
  const records: DownstreamRecord[] = [];
  const waiters = new Set<() => void>();
  return {
    records,
    receive(bytes) {
      records.push(...reader.push(bytes));
      for (const wake of waiters) wake();
    },
    send(...upstream) {
      transport.send(encodeTerminalRecords(upstream));
    },
    output(mountId) {
      return Buffer.concat(
        records.flatMap((record) =>
          record.kind === "output" && record.mountId === mountId ? [record.data] : [],
        ),
      );
    },
    control(mountId, takeId, timeout = 10_000) {
      const find = () =>
        records.find(
          (record): record is ControlRecord =>
            record.kind === "control" && record.mountId === mountId && record.takeId === takeId,
        );
      return new Promise((resolve, reject) => {
        const check = () => {
          const found = find();
          if (!found) return;
          clearTimeout(timer);
          waiters.delete(check);
          resolve(found);
        };
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`等不到挂载 ${mountId} 的接管回执 ${takeId}`));
        }, timeout);
        waiters.add(check);
        check();
      });
    },
    close: () => transport.close(),
  };
}

/** 以 `cookie` 的身份打开 `origin` 上的数据通道（Node 的 WebSocket 允许带 Cookie 与 Origin 请求头）。 */
export async function openRecordsChannel(origin: string, cookie: string): Promise<RecordsChannel> {
  const url = new URL(TERMINAL_RECORDS_PATH, origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url, {
    protocols: [TERMINAL_RECORDS_PROTOCOL],
    headers: { Cookie: cookie, Origin: origin },
  } as unknown as string[]);
  socket.binaryType = "arraybuffer";
  const client = recordsClient({
    send: (bytes) => socket.send(new Uint8Array(bytes)),
    close: () => socket.close(),
  });
  socket.addEventListener("message", (event) => {
    if (event.data instanceof ArrayBuffer) client.receive(new Uint8Array(event.data));
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  return client;
}

/**
 * 受信设备经中继打开远程电脑的数据通道（与 Web 的数据通道 worker 同一条隧道，SIGO-293）：每次现签 observe 证明。
 * 打不开时返回响应状态（未受信、撤权等），打开时 status 为 200。`proof` 给出时不现签，原样用它（构造被拒场景）。
 */
export async function openDeviceRecords(
  target: EnvironmentTarget,
  device: TestDevice | null,
  session: string | null,
  proof?: unknown,
): Promise<{ status: number; channel?: RecordsChannel }> {
  if (proof === undefined) {
    if (!device) throw new Error("没有设备也没有现成证明。");
    proof = await proveDevice(target, device, "observe", session);
  }
  const controller = new AbortController();
  const tunnel = await openRecordsThroughRelay(
    {
      service: target.service,
      environmentId: target.environmentId,
      pin: target.pin,
      credential: target.accountToken,
      openSocket: (url, protocols) =>
        new WebSocket(url, {
          protocols,
          headers: { Origin: target.webOrigin },
        } as unknown as string[]),
    },
    { proof: JSON.stringify(proof), session },
    controller.signal,
  );
  if (tunnel.head.status !== 200) {
    tunnel.close();
    return { status: tunnel.head.status };
  }
  let sending = Promise.resolve();
  const client = recordsClient({
    send(bytes) {
      sending = sending.then(() => tunnel.send(bytes)).catch(() => undefined);
    },
    close() {
      controller.abort();
      tunnel.close();
    },
  });
  void (async () => {
    try {
      for await (const chunk of tunnel.body) client.receive(chunk);
    } catch {
      // 隧道关闭或断开。
    }
  })();
  return { status: 200, channel: client };
}

/** 页面所在 BrowserContext 对页面来源的 cookie（本机主人会话）。 */
export async function pageCookie(page: Page): Promise<string> {
  const origin = new URL(page.url()).origin;
  return (await page.context().cookies(origin))
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
}

/** 经页面同源的终端目录把地址换成完整引用。 */
export async function referenceFor(page: Page, address: string): Promise<TerminalReference> {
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
  return { environmentId: directory.environmentId, coreId: core.coreId, address };
}

/**
 * 以页面同一会话另开一条数据通道，挂上终端并按 75×23 接管：验证前台失权。返回接管结果与通道，
 * 用完 `close()`（相当于这个查看者离开）。
 */
export async function takeFromOtherViewer(
  page: Page,
  address: string,
  grid = { cols: 75, rows: 23 },
): Promise<{ control: ControlRecord; channel: RecordsChannel }> {
  const reference = await referenceFor(page, address);
  const channel = await openRecordsChannel(new URL(page.url()).origin, await pageCookie(page));
  try {
    channel.send(
      { kind: "mount", mountId: 1, visible: true, reference },
      { kind: "take", mountId: 1, takeId: 1, ...grid },
    );
    return { control: await channel.control(1, 1), channel };
  } catch (error) {
    channel.close();
    throw error;
  }
}

/**
 * 以页面同一会话另开一条数据通道，后台挂上终端（不可见、不接管）盯着输入权：`current()` 给最近一条控制记录的
 * 持有方与代次（epoch 按这条挂载单调递增，输入权代次每变一次加一）。用完 `close()`。
 */
export async function watchControl(page: Page, address: string) {
  const reference = await referenceFor(page, address);
  const channel = await openRecordsChannel(new URL(page.url()).origin, await pageCookie(page));
  channel.send({ kind: "mount", mountId: 1, visible: false, reference });
  try {
    await channel.control(1, 0);
  } catch (error) {
    channel.close();
    throw error;
  }
  return {
    current() {
      const control = channel.records.findLast(
        (record): record is ControlRecord => record.kind === "control" && record.mountId === 1,
      );
      if (!control) throw new Error("还没有控制记录");
      return {
        owner: control.owner,
        epoch: control.epoch,
        holder: control.owner === "other" ? control.holder : undefined,
      };
    },
    close: () => channel.close(),
  };
}
