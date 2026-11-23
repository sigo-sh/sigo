import type { DesktopSecurityNotice } from "@sigla/desktop-bridge";

import type { SecurityIncidentLog } from "./securityIncidents";

/**
 * main 防换钥（ADR-0277 §10，补 ADR-0210 §4）。
 *
 * 威胁：沙箱里的命令能经 `security` 不弹框删掉 Sigla 的 Safe Storage 条目，再种一条同名条目。条目被删，
 * Electron 会静默新建 key；条目被换，Sigla 会以自己的名义弹钥匙串密码框，用户一输，agent 私钥就用攻击者已知的
 * key 加密。
 *
 * 做法（SIGLA-2243 大佬拍板：ready 前自动复位）：
 * - **ready 前**（`checkAtStartup`）：Chromium 一取 key 就进程内缓存，开了 cookie 加密后启动即取，所以只能在它碰
 *   Keychain 之前判。条目缺失 / `cdat` 与基线不符 / 上次运行期标了复位 ⇒ 记 `safe_storage_tampered`、
 *   归档旧 `agent-keys.json`（旧密文本来就解不开）、删掉被换的条目，让 Sigla 自己重建新 key；渲染层 account
 *   发现没 key 即走 approveAgent = 重新授权。被换的条目一次都不读，不会弹密码框。
 * - **运行期**（`reportCipherFailure`）：解密失败 / 加密不可用 ⇒ 本次会话锁住金库（不读、不用当前 key 加密
 *   任何东西），记事故，标「下次启动复位」，提示用户重启。
 * - 基线：首次存 key 时记条目 `cdat`（`keyStored`）；老版本升级（有 key 无基线）在启动时以当前条目立基线。
 */

/** macOS Keychain 里 `<App> Safe Storage` 条目的只读视图；Windows（DPAPI，无条目）传 `null`。 */
export interface SafeStorageKeychain {
  /** 条目 `cdat`（读属性不弹框）；条目不存在 ⇒ `null`。 */
  creationDate(): string | null;
  /** 删除条目（不存在则 no-op）。只在 ready 前复位时调用。 */
  deleteEntry(): void;
}

export interface SafeStorageGuardStateFile {
  read(): string | null;
  /** 🔴 原子替换。 */
  write(contents: string): void;
}

export interface AgentKeysOnDisk {
  /** `agent-keys.json` 存在且有槽位（文件认不出也算有）。 */
  hasKeys(): boolean;
  /** 改名归档（不删：留给人工排查），之后金库视为空。 */
  archive(): void;
}

export type SafeStorageTamperReason =
  "entry_missing" | "entry_replaced" | "decrypt_failed" | "encryption_unavailable";

type GuardState = {
  version: 1;
  /** 基线：条目 `cdat`；`null` = 还没立。 */
  entryCreatedAt: string | null;
  /** 运行期发现、待下次 ready 前复位的原因。 */
  resetOnNextLaunch: SafeStorageTamperReason | null;
  notice: DesktopSecurityNotice | null;
};

const EMPTY_STATE: GuardState = {
  version: 1,
  entryCreatedAt: null,
  resetOnNextLaunch: null,
  notice: null,
};

const TAMPER_REASONS: readonly SafeStorageTamperReason[] = [
  "entry_missing",
  "entry_replaced",
  "decrypt_failed",
  "encryption_unavailable",
];
const NOTICES: readonly DesktopSecurityNotice[] = ["agent_key_reset", "restart_required"];

const pick = <T extends string>(allowed: readonly T[], value: unknown): T | null =>
  allowed.includes(value as T) ? (value as T) : null;

/**
 * 文件缺失 = 首次运行 / 升级上来，按「无基线」处理。文件坏了同样回到无基线（下次以当前条目重立），并响亮记一笔：
 * 能改 userData 的进程本来就够得着 agent-keys.json，H2 已对沙箱子进程硬拦 userData，这里不再加一道。
 */
function parseState(raw: string | null): GuardState {
  if (raw === null) return EMPTY_STATE;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof GuardState, unknown>> | null;
    return {
      version: 1,
      entryCreatedAt: typeof parsed?.entryCreatedAt === "string" ? parsed.entryCreatedAt : null,
      resetOnNextLaunch: pick(TAMPER_REASONS, parsed?.resetOnNextLaunch),
      notice: pick(NOTICES, parsed?.notice),
    };
  } catch (error) {
    console.error("[safe-storage-guard] state file unreadable, starting without baseline", error);
    return EMPTY_STATE;
  }
}

export interface SafeStorageGuard {
  /** 🔴 必须在 `app.whenReady()` 之前、任何 `safeStorage` / cookie 访问之前调用。 */
  checkAtStartup(): void;
  /**
   * 启动检查本身出错（`security` 异常、归档失败等）时调用：判不了就按最坏处理，本次锁住金库、提示重启；
   * 不记事故、不标复位，下次启动重新检查。
   */
  failClosed(): void;
  /** 本次会话金库是否锁住（运行期发现篡改后为 true，直到重启复位）。 */
  locked(): boolean;
  reportCipherFailure(reason: "decrypt_failed" | "encryption_unavailable"): void;
  /** 金库成功存下一把 key 之后调用：还没基线就以当前条目立基线。 */
  keyStored(): void;
  /** 待渲染层提示的安全通知；用户确认后清掉。 */
  notice(): DesktopSecurityNotice | null;
  acknowledgeNotice(): void;
}

export function createSafeStorageGuard({
  keychain,
  stateFile,
  agentKeys,
  incidents,
}: {
  keychain: SafeStorageKeychain | null;
  stateFile: SafeStorageGuardStateFile;
  agentKeys: AgentKeysOnDisk;
  incidents: Pick<SecurityIncidentLog, "record">;
}): SafeStorageGuard {
  let state = parseState(stateFile.read());
  let sessionLocked = false;
  // 只在本次会话有效的通知（`failClosed`）：不落盘，下次启动重新检查。
  let sessionNotice: DesktopSecurityNotice | null = null;
  const save = (next: GuardState) => {
    state = next;
    stateFile.write(JSON.stringify(next));
  };

  const startupTamperReason = (): SafeStorageTamperReason | null => {
    if (!keychain) return null;
    const current = keychain.creationDate();
    if (state.entryCreatedAt !== null) {
      if (current === null) return "entry_missing";
      return current === state.entryCreatedAt ? null : "entry_replaced";
    }
    // 没基线：只有手上有 key 时条目缺失才算（全新安装时条目本来就还没建）。
    if (agentKeys.hasKeys() && current === null) return "entry_missing";
    return null;
  };

  return {
    checkAtStartup() {
      const detected = startupTamperReason();
      // 启动时新发现的才记；单纯因运行期标记而复位的，事故在运行期已记过。
      if (detected) incidents.record("safe_storage_tampered", { reason: detected });
      if (detected || state.resetOnNextLaunch) {
        if (agentKeys.hasKeys()) agentKeys.archive();
        keychain?.deleteEntry();
        save({ ...EMPTY_STATE, notice: "agent_key_reset" });
        return;
      }
      // 开了 cookie 加密，Chromium 首启就建条目：一见到就立基线，缩短「被换了却当成正版」的窗口。
      if (keychain && state.entryCreatedAt === null) {
        const current = keychain.creationDate();
        if (current !== null) save({ ...state, entryCreatedAt: current });
      }
    },
    failClosed() {
      sessionLocked = true;
      sessionNotice = "restart_required";
    },
    locked: () => sessionLocked,
    reportCipherFailure(reason) {
      if (sessionLocked) return;
      sessionLocked = true;
      incidents.record("safe_storage_tampered", { reason });
      save({ ...state, resetOnNextLaunch: reason, notice: "restart_required" });
    },
    keyStored() {
      if (!keychain || state.entryCreatedAt !== null) return;
      const current = keychain.creationDate();
      if (current !== null) save({ ...state, entryCreatedAt: current });
    },
    notice: () => sessionNotice ?? state.notice,
    acknowledgeNotice() {
      sessionNotice = null;
      if (state.notice !== null) save({ ...state, notice: null });
    },
  };
}
