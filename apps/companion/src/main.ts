#!/usr/bin/env node
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import {
  Access,
  issueLocalOwnerToken,
  LOCAL_TOKEN_TTL_MS,
  localWorkbenchUrl,
  readLocalCredential,
} from "@sigo/access/server";
import { formatUserCode } from "@sigo/accounts/contract";
import { describeCompanionHolder } from "@sigo/environment/contract";
import {
  checkAccountLink,
  environmentName,
  loginEnvironment,
  type AccountLinkState,
  type CoreReport,
  type LoginOutcome,
} from "@sigo/environment/server";
import { readRelayOrigin } from "@sigo/relay/contract";

import { startCompanion, unlinkedNotice } from "./daemon.ts";
import { runDevicesCommand } from "./devices-command.ts";
import { readInstanceHolder } from "./instance-lock.ts";

const stateDirectory = process.env.SIGO_STATE_DIR || join(homedir(), ".sigo");
/** 显式的 SIGO_RELAY_ORIGIN；不设时 Companion 用账号链接的服务。 */
function configuredRelayOrigin(): URL | undefined {
  const configured = process.env.SIGO_RELAY_ORIGIN;
  if (!configured) return;
  const relay = readRelayOrigin(configured);
  if (!relay) throw new Error("SIGO_RELAY_ORIGIN must be an HTTPS origin or http://127.0.0.1.");
  return relay;
}

/** `sigo login` 的结果文案；成功返回 0，其余都让进程以 1 退出。 */
function reportLogin(outcome: LoginOutcome): number {
  switch (outcome.kind) {
    case "linked":
      console.log(`这台电脑已挂到账号 ${outcome.account.name}（${outcome.account.email}）。`);
      return 0;
    case "denied":
      console.error("登录已被拒绝，这台电脑没有挂到账号。");
      return 1;
    case "expired":
      console.error("短码已过期，请重新运行 sigo login。");
      return 1;
    case "quota_reached":
      console.error(
        `账号 ${outcome.account.name} 的电脑已达上限（${outcome.quota} / ${outcome.quota} 台），这台电脑没有挂上。` +
          "手机和浏览器不占名额。",
      );
      return 1;
    case "environment_taken":
      console.error("这台电脑已经挂在另一个账号上，没有改挂到 " + outcome.account.name + "。");
      return 1;
  }
}

/** `sigo status` 的文案；无法确认链接时返回 1。 */
function reportAccountLink(state: AccountLinkState, trustedDevices: number): number {
  switch (state.kind) {
    case "not_linked":
      console.log("这台电脑还没有挂到账号。运行 sigo login 登录。");
      return 0;
    case "linked":
      console.log(`这台电脑挂在账号上（${state.link.service}）。已信任 ${trustedDevices} 台设备。`);
      return 0;
    case "unlinked":
      console.log(unlinkedNotice(state.link.service, trustedDevices));
      return 0;
    case "unknown":
      console.error(`暂时连不上 ${state.link.service}，无法确认这台电脑是否仍挂在账号上。`);
      return 1;
  }
}

const coreSourceNames = {
  explicit: "HC_SOCKET",
  selected: "桌面里保存的选择",
  scanned: "本机扫描",
} as const;

/** `sigo start` 启动后的一行 core 状态，写进常驻服务的日志；不打印 socket 路径。 */
function describeCore(report: CoreReport): string {
  const source = coreSourceNames[report.source.kind];
  if (report.state === "reachable") return `已连上 core（${source}）。`;
  if (report.source.sockets.length === 0)
    return `没有发现本机 core（${source}）。有请求时会重新查找。`;
  return `连不上 core（${source}）。有请求时会重新连接。`;
}

/** 用系统默认浏览器打开地址；没有图形环境（ssh 到服务器）时打不开也不算失败，地址已经打印。 */
function openInBrowser(url: URL): void {
  const [command, ...args] =
    process.platform === "darwin"
      ? ["open", url.href]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url.href]
        : ["xdg-open", url.href];
  if (!command) return;
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}

/** `sigo open`：读本机凭据现签一次性 token，打印并在浏览器里打开本机工作台。 */
async function openLocalWorkbench(printOnly: boolean): Promise<number> {
  const holder = await readInstanceHolder(stateDirectory);
  const credential = holder && readLocalCredential(stateDirectory);
  if (!credential) {
    console.error("Companion 没有在运行。先运行 sigo start（或打开桌面 App），再运行 sigo open。");
    return 1;
  }
  const url = localWorkbenchUrl(credential, issueLocalOwnerToken(credential));
  console.log(`本机工作台（${LOCAL_TOKEN_TTL_MS / 60_000} 分钟内打开，只能用一次）：`);
  console.log(url.href);
  if (!printOnly) openInBrowser(url);
  return 0;
}

const usage = `用法：sigo <命令>

  sigo login               把这台电脑挂到 Sigo 账号（需设置 SIGO_SERVICE_ORIGIN）
  sigo start               在前台运行 Companion，打印本机工作台地址，接入账号所在服务的中继
  sigo open [--print]      在浏览器里打开本机工作台（--print 只打印地址）
  sigo status              查看账号链接和 Companion 是否在运行
  sigo devices [子命令]    列出、确认、撤销或审批接入这台电脑的设备
  sigo help                显示本说明

core 按「HC_SOCKET → 桌面里保存的 core 选择 → 本机扫描」取；状态目录取 SIGO_STATE_DIR，默认 ~/.sigo。`;

const command = process.argv[2];
if (command === "help" || command === "--help" || command === "-h") {
  console.log(usage);
} else if (command === undefined) {
  // 不把无参调用当作 start：常驻服务写错参数时应当失败退出，而不是悄悄起一个 Companion。
  console.error(usage);
  process.exitCode = 1;
} else if (command === "login") {
  const service = readRelayOrigin(process.env.SIGO_SERVICE_ORIGIN);
  if (!service) throw new Error("Set SIGO_SERVICE_ORIGIN to the Sigo service origin.");
  const outcome = await loginEnvironment({
    service,
    stateDirectory,
    name: environmentName(),
    onCode(code) {
      console.log(`在手机或浏览器上打开下面的地址，核对短码 ${formatUserCode(code.user_code)}：`);
      console.log(code.verification_uri_complete);
      console.log(`等待确认…（${Math.round(code.expires_in / 60)} 分钟内有效）`);
    },
  });
  process.exitCode = reportLogin(outcome);
} else if (command === "status") {
  const state = await checkAccountLink(stateDirectory);
  const access = new Access(stateDirectory);
  try {
    process.exitCode = reportAccountLink(state, access.trustedDeviceIds().length);
  } finally {
    access.close();
  }
  const holder = await readInstanceHolder(stateDirectory);
  console.log(
    holder
      ? `Companion 正在运行：${describeCompanionHolder(holder).detail}。`
      : "Companion 没有在运行。",
  );
} else if (command === "open") {
  process.exitCode = await openLocalWorkbench(process.argv.slice(3).includes("--print"));
} else if (command === "devices") {
  process.exitCode = runDevicesCommand(stateDirectory, process.argv.slice(3));
} else if (command === "start") {
  // core 按「HC_SOCKET → 保存的选择 → 本机扫描」取，与桌面同一个来源；
  // SIGO_CORE_SOCKETS 只在多 core 时追加在 HC_SOCKET 之后，此时 HC_SOCKET 必填。
  const additionalSockets: unknown = JSON.parse(process.env.SIGO_CORE_SOCKETS || "[]");
  if (
    !Array.isArray(additionalSockets) ||
    !additionalSockets.every((path): path is string => typeof path === "string" && isAbsolute(path))
  )
    throw new Error("SIGO_CORE_SOCKETS must be a JSON array of absolute socket paths.");
  const socketPath = process.env.HC_SOCKET;
  if (socketPath && !isAbsolute(socketPath)) throw new Error("HC_SOCKET must be absolute.");
  if (additionalSockets.length && !socketPath)
    throw new Error("Set HC_SOCKET when using SIGO_CORE_SOCKETS.");
  const coreSockets =
    socketPath && additionalSockets.length ? [socketPath, ...additionalSockets] : undefined;

  // 本机回环端口：本机工作台页面、API 与中继隧道转入，默认由系统分配。
  const port = Number(process.env.SIGO_PORT || 0);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid SIGO_PORT.");
  const relayOrigin = configuredRelayOrigin();
  // 「稍后提醒」时长（毫秒），默认 1 小时；只为验收时观察到点补推而缩短。
  const snooze = process.env.SIGO_INBOX_SNOOZE_MS;
  const inboxSnoozeMs = snooze ? Number(snooze) : undefined;
  if (inboxSnoozeMs !== undefined && !(Number.isInteger(inboxSnoozeMs) && inboxSnoozeMs > 0))
    throw new Error("Invalid SIGO_INBOX_SNOOZE_MS.");
  const result = await startCompanion({
    host: "cli",
    stateDirectory,
    ...(coreSockets && { coreSockets }),
    port,
    ...(relayOrigin && { relayOrigin }),
    ...(process.env.SIGO_EXPO_PUSH_ORIGIN && {
      pushOrigin: process.env.SIGO_EXPO_PUSH_ORIGIN,
    }),
    ...(process.env.SIGO_EXPO_ACCESS_TOKEN && {
      pushAccessToken: process.env.SIGO_EXPO_ACCESS_TOKEN,
    }),
    ...(inboxSnoozeMs !== undefined && { inboxSnoozeMs }),
  });
  if (result.kind === "already_running") {
    console.error(
      `这台电脑上已有 Companion 在运行：${describeCompanionHolder(result.holder).detail}。先停掉它再启动。`,
    );
    process.exitCode = 1;
  } else {
    const { companion } = result;
    // stop() 关闭存储、释放锁后直接退出：中继迟迟不回关闭帧时，残留的 WebSocket 不能让进程挂着；
    // 进程退出即断开 TCP，中继随之看到离线。与桌面 utility process 的停止方式一致。
    const stop = () => void companion.stop().then(() => process.exit());
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    console.log(
      `本机工作台（${LOCAL_TOKEN_TTL_MS / 60_000} 分钟内打开；之后用 sigo open 重新打开）：`,
    );
    console.log(companion.localWorkbenchUrl().href);
    console.log(describeCore(await companion.core()));
  }
} else {
  console.error(`未知命令：${command}\n\n${usage}`);
  process.exitCode = 1;
}
