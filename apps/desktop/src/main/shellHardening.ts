import { spawnSync } from "node:child_process";
import { renameSync } from "node:fs";

import { app } from "electron";

import { AGENT_KEYS_FILE } from "./agentKeyVault";
import { findDebugLaunchSwitches } from "./debugLaunch";
import { parseKeychainCreationDate, safeStorageKeychainEntry } from "./keychainEntry";
import {
  createSafeStorageGuard,
  type SafeStorageGuard,
  type SafeStorageKeychain,
} from "./safeStorageGuard";
import { createSecurityIncidentLog, type SecurityIncidentLog } from "./securityIncidents";
import { appendUserDataLog, userDataFile, userDataPath } from "./userDataFiles";

/**
 * 桌面壳自身防线的 Electron 装配（ADR-0265 §3–§4、ADR-0273 §5、ADR-0277 §10）。判据与状态机都是纯函数 /
 * 注入式模块（`debugLaunch.ts` / `safeStorageGuard.ts` / `securityIncidents.ts`），这里只接 userData 与 Keychain。
 */

/** 本机安全日志与「待上报」队列（执行器 SIGLA-2248 之后读队列上报）。 */
export function securityIncidentLog(): SecurityIncidentLog {
  return createSecurityIncidentLog({
    pendingFile: userDataFile("security-incidents.json"),
    appendLog: (line) => appendUserDataLog("security.log", line),
  });
}

/**
 * 打包版启动自检（ADR-0265 §4）：带调试开关启动 ⇒ 记 `debug_launch_rejected` 并立即退出，不建窗口。
 * 返回 true = 已拒绝，调用方不得继续装配。未打包（dev / e2e）不检查。
 */
export function rejectDebugLaunch(): boolean {
  if (!app.isPackaged) return false;
  const switches = findDebugLaunchSwitches({
    argv: process.argv,
    env: process.env,
    platform: process.platform,
  });
  if (switches.length === 0) return false;
  try {
    securityIncidentLog().record("debug_launch_rejected", { switches });
  } catch (error) {
    // 记不下也照样退：自检的职责是拒绝启动，留痕是尽力。
    console.error("[hardening] failed to record debug launch", error);
  }
  app.exit(1);
  return true;
}

const SECURITY_CLI = "/usr/bin/security";
/** `security` 找不到条目的退出码（errSecItemNotFound）。 */
const ITEM_NOT_FOUND = 44;

/** macOS：经 `security` 读 / 删 Electron 的 `<App> Safe Storage` 条目。只读属性（不带 `-w`），不弹框。 */
function macSafeStorageKeychain(): SafeStorageKeychain {
  const { service, account } = safeStorageKeychainEntry(app.getName());
  const run = (command: string) => {
    const result = spawnSync(SECURITY_CLI, [command, "-s", service, "-a", account], {
      encoding: "utf8",
      timeout: 5_000,
    });
    if (result.status === 0 || result.status === ITEM_NOT_FOUND) return result;
    // 其余失败不当「条目缺失」：那会误复位用户的 key。抛给调用方跳过本次检查。
    throw new Error(`${SECURITY_CLI} ${command} failed: ${result.error ?? result.stderr}`);
  };
  return {
    creationDate() {
      const result = run("find-generic-password");
      if (result.status === ITEM_NOT_FOUND) return null;
      const cdat = parseKeychainCreationDate(result.stdout);
      if (cdat === null) throw new Error("keychain entry has no cdat");
      return cdat;
    },
    deleteEntry() {
      run("delete-generic-password");
    },
  };
}

function agentKeysOnDisk() {
  const file = userDataFile(AGENT_KEYS_FILE);
  return {
    hasKeys() {
      const raw = file.read();
      if (raw === null) return false;
      try {
        const slots = (JSON.parse(raw) as { slots?: unknown } | null)?.slots;
        return typeof slots !== "object" || slots === null || Object.keys(slots).length > 0;
      } catch {
        return true;
      }
    },
    archive() {
      renameSync(
        userDataPath(AGENT_KEYS_FILE),
        userDataPath(AGENT_KEYS_FILE.replace(/\.json$/, `.tampered-${Date.now()}.json`)),
      );
    },
  };
}

/**
 * 建防换钥 guard 并做 ready 前检查。🔴 必须在 `app.whenReady()` 之前调用：Chromium 一碰 Keychain 就缓存 key。
 * 检查本身出错（`security` 异常等）不阻止启动、不误复位，但本次锁住金库（fail closed）。
 */
export function installSafeStorageGuard(): SafeStorageGuard {
  const guard = createSafeStorageGuard({
    keychain: process.platform === "darwin" ? macSafeStorageKeychain() : null,
    stateFile: userDataFile("safe-storage-guard.json"),
    agentKeys: agentKeysOnDisk(),
    incidents: securityIncidentLog(),
  });
  try {
    guard.checkAtStartup();
  } catch (error) {
    console.error("[hardening] safe storage startup check failed", error);
    guard.failClosed();
  }
  return guard;
}
