import type { ChromeLike, NativePort } from "./chromeLike";
import { createRouter } from "./router";

/**
 * 扩展后台（MV3 service worker）：连本机 Sigla 的 relay（Native Messaging），把执行器的请求交给路由。
 *
 * 两个网络的 App 各有一个宿主（`<appId>.relay`），同一个扩展两个都连，连得上哪个算哪个；连不上（App 没开 / 执行器没跑）
 * 每分钟由 alarm 重试。连着的 Native Messaging 端口会让 service worker 保持存活。
 */
const HOSTS = ["pro.sigla.desktop.relay", "pro.sigla.desktop.testnet.relay"];
const RECONNECT_ALARM = "sigla-relay-reconnect";

const chromeApi = (globalThis as unknown as { chrome: ChromeLike }).chrome;
const router = createRouter({ chrome: chromeApi });
const ports = new Map<string, NativePort>();

function connect(host: string): void {
  if (ports.has(host)) return;
  let port: NativePort;
  try {
    port = chromeApi.runtime.connectNative(host);
  } catch {
    return;
  }
  ports.set(host, port);
  port.onDisconnect.addListener(() => {
    if (ports.get(host) === port) ports.delete(host);
  });
  port.onMessage.addListener((message) => {
    void router.handle(message).then((response) => {
      if (response !== null && ports.get(host) === port) port.postMessage(response);
    });
  });
}

function connectAll(): void {
  for (const host of HOSTS) connect(host);
}

void chromeApi.alarms.create(RECONNECT_ALARM, { periodInMinutes: 1 });
chromeApi.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) connectAll();
});
connectAll();

// Playwright 冒烟（真 Chromium 载 unpacked 扩展）没有 Native Messaging 宿主，经这个钩子直接调路由。
(globalThis as unknown as { siglaRelayHandle: typeof router.handle }).siglaRelayHandle = (
  message,
) => router.handle(message);
