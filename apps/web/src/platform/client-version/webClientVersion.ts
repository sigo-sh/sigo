import {
  createClientVersionStatus,
  installClientVersionTransport,
  type ClientAppVersion,
} from "@sigla/client-version";

/**
 * web / 桌面渲染层的最低客户端版本闸接线（ADR-0319 §6）：给自家 Worker 的请求带版本头，认出 426 后——
 * - web：整页刷新拿新部署，每个 `release` 最多自动刷新一次（`sessionStorage` 守门）；刷新后仍被拒、或守门存储不可用，
 *   改显示静态提示页（`ClientVersionBlocker`），不再自动刷新，免得刷新死循环。
 * - 桌面：不刷新（刷新拿到的还是包内同一份渲染层），直接进阻断框，由它触发 electron-updater 检查下载。
 */

export const webClientVersionStatus = createClientVersionStatus();

const AUTO_RELOAD_KEY = "sigla.client-version.auto-reload";

type GuardStorage = Pick<Storage, "getItem" | "setItem">;

function sessionStorageOrNull(): GuardStorage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** 本 `release` 还没自动刷新过就记下并刷新，返回 true；刷过了 / 存储不可用（无法守门）返回 false。 */
export function reloadOncePerRelease(
  release: string,
  storage: GuardStorage | null,
  reload: () => void,
): boolean {
  if (storage === null) return false;
  try {
    if (storage.getItem(AUTO_RELOAD_KEY) === release) return false;
    storage.setItem(AUTO_RELOAD_KEY, release);
  } catch {
    return false;
  }
  reload();
  return true;
}

export function installWebClientVersion(options: {
  readonly appVersion: ClientAppVersion;
  readonly origins: readonly (string | undefined)[];
}): () => void {
  const { appVersion } = options;
  return installClientVersionTransport({
    appVersion,
    origins: options.origins,
    onUnsupported: (info) => {
      if (
        appVersion.platform === "web" &&
        reloadOncePerRelease(appVersion.version, sessionStorageOrNull(), () =>
          globalThis.location.reload(),
        )
      )
        return;
      webClientVersionStatus.report(info);
    },
  });
}
