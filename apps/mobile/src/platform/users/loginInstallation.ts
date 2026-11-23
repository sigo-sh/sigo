import { loginInstallationInfo } from "./loginInstallationInfo";
import { withUserData } from "./userDataAccess";
import type { UserSessionMetadata } from "./userSessionAccess";

const enrolled = new Map<string, Promise<void>>();

/** 兼容已有会话恢复；同安装重新登录只替换该用户旧会话。 */
export function ensureLoginDevice(metadata: UserSessionMetadata): Promise<void> {
  const key = JSON.stringify([
    metadata.apiOrigin,
    metadata.userId,
    metadata.revision,
    metadata.walletEpoch,
  ]);
  let pending = enrolled.get(key);
  if (!pending) {
    pending = loginInstallationInfo()
      .then((installation) =>
        withUserData(metadata, (api, token) => api.enrollDevice(token, installation)),
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        enrolled.delete(key);
        throw error;
      });
    enrolled.clear();
    enrolled.set(key, pending);
  }
  return pending;
}
