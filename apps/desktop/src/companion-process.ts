import { homedir } from "node:os";
import { join } from "node:path";

import { startCompanion, type Companion } from "@sigo/companion/daemon";
import { readRelayOrigin } from "@sigo/relay/contract";

import {
  hostMessageSchema,
  type DeviceAction,
  type DeviceResult,
  type TicketAction,
  type TicketResult,
} from "./companion-messages.ts";

// 桌面托管的 Companion：在 Electron utility process 里运行，关窗后继续在线，退出 App 时由主进程要求停止。
// core 每次连接前按「HC_SOCKET → 保存的选择 → 本机扫描」重新取，和桌面工作台同一个来源。
// 「账号与设备」页的设备操作和「添加手机」的 ticket 由主进程转来，在这里直接改本机 Access（不经云端）。

function post(message: unknown) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Electron ParentPort 不是 window.postMessage，没有 targetOrigin 参数。
  process.parentPort.postMessage(message);
}

const relayOrigin = readRelayOrigin(process.env.SIGO_RELAY_ORIGIN);
const started = await startCompanion({
  host: "desktop",
  stateDirectory: process.env.SIGO_STATE_DIR || join(homedir(), ".sigo"),
  // 中继是跨网入口，本机监听只给隧道转发用，端口由系统分配，避免与单独运行的 Companion 冲突。
  port: 0,
  ...(relayOrigin && { relayOrigin }),
  onDevicesChange: () => post("devices-changed"),
  onDeviceControl: ({ coreId, address }, holder) =>
    post({ kind: "device-control", coreId, address, holder }),
  onDeviceViewers: ({ coreId, address }, viewers) =>
    post({ kind: "device-viewers", coreId, address, viewers }),
});
// 状态目录已被另一个 Companion 持有（例如命令行的 sigo）：不启动第二个，把持有者告诉主进程，
// 由 CompanionHost 进入 blocked_by_cli、请本进程停止并低频重试。停止前设备与 ticket 请求按失败应答。
const companion = started.kind === "started" ? started.companion : undefined;
if (started.kind === "already_running") post({ kind: "already-running", holder: started.holder });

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
  else if (message.data === "switch-core") companion?.switchCore();
  else if (message.data === "stop")
    void (companion?.stop() ?? Promise.resolve()).then(() => {
      process.exit(0);
    });
  else if (message.data.kind === "computer-control") {
    // 启动前收到的由主进程在 ready 后补发。
    const { coreId, address, held } = message.data;
    companion?.setComputerControl({ coreId, address }, held);
  } else if (message.data.kind === "computer-viewers") {
    // 同上：启动前收到的由主进程在 ready 后补发。
    const { coreId, address, viewers } = message.data;
    companion?.setComputerViewers({ coreId, address }, viewers);
  } else if (message.data.kind === "desktop-focus") {
    // 同上：启动前收到的由主进程在 ready 后补发（带原来的聚焦起点）。
    companion?.setDesktopFocus(message.data.terminal, message.data.since);
  } else if (message.data.kind === "desktop-presence") {
    companion?.setDesktopPresence(message.data.away, message.data.at);
  } else if (!companion) post({ kind: message.data.kind, id: message.data.id });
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
if (companion) post("ready");
