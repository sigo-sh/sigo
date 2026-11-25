import { homedir } from "node:os";
import { join } from "node:path";

import { startCompanion, type Companion } from "@sigo/companion/daemon";
import { discoverLocalCoreSockets } from "@sigo/environment/server";
import { readRelayOrigin } from "@sigo/relay/contract";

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

const relayOrigin = readRelayOrigin(process.env.SIGO_RELAY_ORIGIN);
const started = await startCompanion({
  host: "desktop",
  stateDirectory: process.env.SIGO_STATE_DIR || join(homedir(), ".sigo"),
  coreSockets: discoverLocalCoreSockets,
  // 中继是跨网入口，本机监听只给隧道转发用，端口由系统分配，避免与单独运行的 Companion 冲突。
  port: 0,
  ...(relayOrigin && { relayOrigin }),
  onDevicesChange: () => post("devices-changed"),
});
// 状态目录已被另一个 Companion 持有（例如命令行的 sigo）：不启动第二个，进程留着不退出，
// 免得 CompanionHost 按退避反复重启去抢锁；设备与 ticket 请求按失败应答。
// 显示「已在命令行运行」和之后的恢复托管由 CompanionHost 的托管状态负责（SIGO-67）。
const companion = started.kind === "started" ? started.companion : undefined;
if (started.kind === "already_running") {
  const { host, pid } = started.holder;
  console.error(`Companion is already running (${host}, pid ${pid}); not starting another.`);
}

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
  if (message.data === "refresh-relay") companion?.refreshRelay();
  else if (message.data === "stop")
    void (companion?.stop() ?? Promise.resolve()).then(() => {
      process.exit(0);
    });
  else if (!companion) post({ kind: message.data.kind, id: message.data.id });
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
