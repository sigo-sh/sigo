import { randomUUID } from "expo-crypto";

import { kvStore } from "../storage/kvStore";

const KEY = "sigla:notification-installation";
let loading: Promise<string> | undefined;

/** 安装标识可公开且不证明硬件；沿用推送的安装 key，重装后的 KV 自然重建。 */
export function appInstallationId(): Promise<string> {
  loading ??= kvStore
    .getItem(KEY)
    .then(async (saved) => {
      if (
        saved !== null &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved)
      )
        return saved;
      const fresh = randomUUID();
      await kvStore.setItem(KEY, fresh);
      return fresh;
    })
    .catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  return loading;
}
