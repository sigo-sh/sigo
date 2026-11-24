import { readRelayOrigin } from "@herdbeat/relay/contract";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";

// 登录页「官方 / 自定义服务」：官方服务地址构建期注入，自建服务由用户在登录页填写并保存在本机。

/**
 * 官方服务，构建时由 EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN 注入；开发构建可用 http://127.0.0.1。
 * 没有配置时只能用自建服务（或终端链接直连）。
 */
export const officialService: URL | undefined = readRelayOrigin(
  process.env.EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN,
);

const SERVICE_KEY = "herdbeat.service";

export function isOfficial(service: URL): boolean {
  return officialService?.origin === service.origin;
}

/** 上次选的服务；没选过或存储读不到时用官方服务。 */
export async function loadServiceChoice(): Promise<URL | undefined> {
  const stored = await getItemAsync(SERVICE_KEY).catch(() => null);
  return readRelayOrigin(stored) ?? officialService;
}

/** 记住选的服务；切回官方时清掉记录，之后跟随构建里的官方地址。 */
export async function saveServiceChoice(service: URL): Promise<void> {
  if (isOfficial(service)) await deleteItemAsync(SERVICE_KEY);
  else await setItemAsync(SERVICE_KEY, service.origin);
}
