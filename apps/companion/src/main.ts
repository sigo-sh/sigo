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

/** Output for `sigo login`; returns 0 on success, 1 otherwise. */
function reportLogin(outcome: LoginOutcome): number {
  switch (outcome.kind) {
    case "linked":
      console.log(
        `This computer is linked to account ${outcome.account.name} (${outcome.account.email}).`,
      );
      return 0;
    case "denied":
      console.error("Sign-in was denied. This computer was not linked to an account.");
      return 1;
    case "expired":
      console.error("Device code expired. Run sigo login again.");
      return 1;
    case "quota_reached":
      console.error(
        `Account ${outcome.account.name} has reached its computer limit (${outcome.quota} / ${outcome.quota}). This computer was not linked. ` +
          "Phones and browsers do not count toward the limit.",
      );
      return 1;
    case "environment_taken":
      console.error(
        `This computer is already linked to another account and was not moved to ${outcome.account.name}.`,
      );
      return 1;
  }
}

/** Output for `sigo status`; returns 1 when the account link could not be verified. */
function reportAccountLink(state: AccountLinkState, trustedDevices: number): number {
  switch (state.kind) {
    case "not_linked":
      console.log("This computer is not linked to an account. Run sigo login to sign in.");
      return 0;
    case "linked":
      console.log(
        `This computer is linked to an account (${state.link.service}). ${trustedDevices} trusted ${trustedDevices === 1 ? "device" : "devices"}.`,
      );
      return 0;
    case "unlinked":
      console.log(unlinkedNotice(state.link.service, trustedDevices));
      return 0;
    case "unknown":
      console.error(
        `Could not reach ${state.link.service} to check whether this computer is still linked to an account.`,
      );
      return 1;
  }
}

const coreSourceNames = {
  explicit: "HC_SOCKET",
  selected: "saved desktop selection",
  scanned: "local scan",
} as const;

/** One-line core status printed after `sigo start`; omits socket paths. */
function describeCore(report: CoreReport): string {
  const source = coreSourceNames[report.source.kind];
  if (report.state === "reachable") return `Connected to core (${source}).`;
  if (report.source.sockets.length === 0)
    return `No local core found (${source}). Will scan again on demand.`;
  return `Could not connect to core (${source}). Will retry on demand.`;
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
    console.error(
      "Companion is not running. Run sigo start (or open the desktop app) before running sigo open.",
    );
    return 1;
  }
  const url = localWorkbenchUrl(credential, issueLocalOwnerToken(credential));
  console.log(`Local workbench (open within ${LOCAL_TOKEN_TTL_MS / 60_000} min; single-use link):`);
  console.log(url.href);
  if (!printOnly) openInBrowser(url);
  return 0;
}

const usage = `Usage: sigo <command>

  sigo login               Link this computer to a Sigo account (requires SIGO_SERVICE_ORIGIN)
  sigo start               Run Companion in the foreground, print the local workbench URL, and connect to the account's relay
  sigo open [--print]      Open the local workbench in a browser (--print prints the URL only)
  sigo status              Show account link status and whether Companion is running
  sigo devices [subcmd]    List, confirm, revoke, restore, or approve devices accessing this computer
  sigo help                Show this help message

core discovery order: HC_SOCKET -> saved desktop selection -> local scan; state directory: SIGO_STATE_DIR (default ~/.sigo).`;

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
      console.log(
        `Open the URL below on your phone or browser and confirm Device code ${formatUserCode(code.user_code)}:`,
      );
      console.log(code.verification_uri_complete);
      console.log(
        `Waiting for confirmation... (expires in ${Math.round(code.expires_in / 60)} min)`,
      );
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
      ? `Companion is running: ${describeCompanionHolder(holder).detail}.`
      : "Companion is not running.",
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
      `Companion is already running on this computer: ${describeCompanionHolder(result.holder).detail}. Stop it first before starting.`,
    );
    process.exitCode = 1;
  } else {
    const { companion } = result;
    // Exit directly after stop() closes storage and releases the lock so a stalled relay close frame
    // cannot keep the process alive; process exit closes the TCP socket and marks the computer offline.
    const stop = () => void companion.stop().then(() => process.exit());
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    console.log(
      `Local workbench (open within ${LOCAL_TOKEN_TTL_MS / 60_000} min; use sigo open later to reopen):`,
    );
    console.log(companion.localWorkbenchUrl().href);
    console.log(describeCore(await companion.core()));
  }
} else {
  console.error(`Unknown command: ${command}\n\n${usage}`);
  process.exitCode = 1;
}
