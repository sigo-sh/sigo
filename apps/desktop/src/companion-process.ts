import { homedir } from "node:os";
import { join } from "node:path";

import { startCompanion, type Companion } from "@herdbeat/companion/daemon";
import { discoverLocalCoreSockets } from "@herdbeat/environment/server";
import { readRelayOrigin } from "@herdbeat/relay/contract";

import {
  hostMessageSchema,
  type DeviceAction,
  type DeviceResult,
  type TicketAction,
  type TicketResult,
} from "./companion-messages.ts";

// 桌面托管的 Companion：在 Electron utility process 里运行，关窗后继续在线，退出 App 时由主进程要求停止。
// core 每次连接前重新发现，和桌面工作台看到的是同一组本机 core。
// 「账号与设备」页的设备操作和「添加手机」的 ticket 由主进程转来，在这里直接改本机 Access（不经云端）。

function post(message: unknown) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Electron ParentPort 不是 window.postMessage，没有 targetOrigin 参数。
  process.parentPort.postMessage(message);
}

const relayOrigin = readRelayOrigin(process.env.HERDBEAT_RELAY_ORIGIN);
const companion = await startCompanion({
  stateDirectory: process.env.HERDBEAT_STATE_DIR || join(homedir(), ".herdbeat"),
  coreSockets: discoverLocalCoreSockets,
  // 中继是跨网入口，本机监听只给隧道转发用，端口由系统分配，避免与单独运行的 Companion 冲突。
  port: 0,
  ...(relayOrigin && { relayOrigin }),
  onDevicesChange: () => post("devices-changed"),
});

function runDeviceAction({ devices }: Companion, request: DeviceAction): DeviceResult {
  switch (request.action) {
    case "list":
      return devices.list();
    case "policy":
      devices.setPolicy(request.policy);
      return { done: true };
    default:
      return { done: devices[request.action](request.deviceId) };
  }
}

async function runTicketAction(
  { tickets }: Companion,
  request: TicketAction,
): Promise<TicketResult> {
  switch (request.action) {
    case "issue":
      return tickets.issue();
    case "status":
      return tickets.status(request.ticket);
    case "cancel":
      tickets.cancel(request.ticket);
      return { done: true };
  }
}

process.parentPort.on("message", ({ data }: { data: unknown }) => {
  const message = hostMessageSchema.safeParse(data);
  if (!message.success) return;
  if (message.data === "refresh-relay") companion.refreshRelay();
  else if (message.data === "stop")
    void companion.stop().then(() => {
      process.exit(0);
    });
  else if (message.data.kind === "tickets") {
    const { id, request } = message.data;
    runTicketAction(companion, request).then(
      (result) => post({ kind: "tickets", id, result }),
      (error: unknown) => {
        console.error(error);
        post({ kind: "tickets", id });
      },
    );
  } else {
    const { id, request } = message.data;
    try {
      post({ kind: "devices", id, result: runDeviceAction(companion, request) });
    } catch (error: unknown) {
      // 本地存储出错：回一个没有结果的应答，主进程按失败处理。
      console.error(error);
      post({ kind: "devices", id });
    }
  }
});
post("ready");
