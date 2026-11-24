import { homedir, hostname } from "node:os";
import { isAbsolute, join } from "node:path";

import { Access } from "@herdbeat/access/server";
import { formatUserCode } from "@herdbeat/accounts/contract";
import {
  checkAccountLink,
  loadEnvironmentId,
  loadRelayIdentity,
  loginEnvironment,
  type AccountLinkState,
  type LoginOutcome,
} from "@herdbeat/environment/server";
import { readRelayOrigin } from "@herdbeat/relay/contract";

import { startCompanion, unlinkedNotice } from "./daemon.ts";

const stateDirectory = process.env.HERDBEAT_STATE_DIR || join(homedir(), ".herdbeat");
function relayLinkSettings() {
  const relay = readRelayOrigin(process.env.HERDBEAT_RELAY_ORIGIN);
  const web = readRelayOrigin(process.env.HERDBEAT_WEB_ORIGIN);
  if (!relay || !web || relay.origin === web.origin)
    throw new Error("Set distinct HERDBEAT_RELAY_ORIGIN and HERDBEAT_WEB_ORIGIN origins.");
  return { relay, web };
}

/** 显式的 HERDBEAT_RELAY_ORIGIN；不设时 Companion 用账号链接的服务。 */
function configuredRelayOrigin(): URL | undefined {
  const configured = process.env.HERDBEAT_RELAY_ORIGIN;
  if (!configured) return;
  const relay = readRelayOrigin(configured);
  if (!relay) throw new Error("HERDBEAT_RELAY_ORIGIN must be an HTTPS origin or http://127.0.0.1.");
  return relay;
}

/** `herdbeat login` 的结果文案；成功返回 0，其余都让进程以 1 退出。 */
function reportLogin(outcome: LoginOutcome): number {
  switch (outcome.kind) {
    case "linked":
      console.log(`这台电脑已挂到账号 ${outcome.account.name}（${outcome.account.email}）。`);
      return 0;
    case "denied":
      console.error("登录已被拒绝，这台电脑没有挂到账号。");
      return 1;
    case "expired":
      console.error("短码已过期，请重新运行 herdbeat login。");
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

/** `herdbeat status` 的文案；无法确认链接时返回 1。 */
function reportAccountLink(state: AccountLinkState, trustedDevices: number): number {
  switch (state.kind) {
    case "not_linked":
      console.log("这台电脑还没有挂到账号。运行 herdbeat login 登录。");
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

const command = process.argv[2];
if (command === "login") {
  const service = readRelayOrigin(process.env.HERDBEAT_SERVICE_ORIGIN);
  if (!service) throw new Error("Set HERDBEAT_SERVICE_ORIGIN to the Herdbeat service origin.");
  const outcome = await loginEnvironment({
    service,
    stateDirectory,
    name: hostname().slice(0, 64) || "Herdbeat",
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
} else if (command === "invite") {
  const access = new Access(stateDirectory);
  try {
    console.log(access.createInvitation());
  } finally {
    access.close();
  }
} else if (command === "relay-link") {
  const { relay, web } = relayLinkSettings();
  const access = new Access(stateDirectory);
  try {
    const id = loadEnvironmentId(stateDirectory);
    const identity = await loadRelayIdentity(stateDirectory);
    web.searchParams.set("relay", relay.origin);
    web.searchParams.set("remote", id);
    web.hash = "pin=" + identity.publicKey;
    console.log(web.href);
  } finally {
    access.close();
  }
} else if (command === undefined) {
  const socketPath = process.env.HC_SOCKET;
  if (!socketPath || !isAbsolute(socketPath))
    throw new Error("Set HC_SOCKET to the absolute path of an existing core socket.");

  const additionalSockets: unknown = JSON.parse(process.env.HERDBEAT_CORE_SOCKETS || "[]");
  if (
    !Array.isArray(additionalSockets) ||
    !additionalSockets.every((path): path is string => typeof path === "string" && isAbsolute(path))
  )
    throw new Error("HERDBEAT_CORE_SOCKETS must be a JSON array of absolute socket paths.");

  const port = Number(process.env.HERDBEAT_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("Invalid HERDBEAT_PORT.");
  const configuredOrigin = process.env.HERDBEAT_ORIGIN;
  const origin = configuredOrigin ? new URL(configuredOrigin) : undefined;
  if (
    origin &&
    ((origin.protocol !== "https:" && origin.origin !== `http://127.0.0.1:${port}`) ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash ||
      origin.username ||
      origin.password)
  ) {
    throw new Error("HERDBEAT_ORIGIN must be an HTTPS origin or the loopback listener origin.");
  }
  const relayOrigin = configuredRelayOrigin();
  const companion = await startCompanion({
    stateDirectory,
    coreSockets: [socketPath, ...additionalSockets],
    port,
    ...(origin && { origin }),
    ...(relayOrigin && { relayOrigin }),
    ...(process.env.HERDBEAT_EXPO_PUSH_ORIGIN && {
      pushOrigin: process.env.HERDBEAT_EXPO_PUSH_ORIGIN,
    }),
    ...(process.env.HERDBEAT_EXPO_ACCESS_TOKEN && {
      pushAccessToken: process.env.HERDBEAT_EXPO_ACCESS_TOKEN,
    }),
  });
  function stop() {
    void companion.stop();
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
} else {
  throw new Error("Usage: herdbeat [login|status|invite|relay-link]");
}
