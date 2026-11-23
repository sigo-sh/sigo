import type { Page } from "@playwright/test";

const STATIC_HOSTS = new Set(["app.hyperliquid-testnet.xyz"]);
const STATIC_RESOURCE_TYPES = new Set(["document", "script", "stylesheet", "image", "font"]);
const ABORTED_STATIC_NOISE = new Set([
  "GET /",
  "HEAD /trade/BTC",
  "GET /audio/short_chime.mp3",
  "GET /favicon-16x16-gray.png",
  "GET /favicon-32x32-gray.png",
]);

/**
 * 已现场确认与 BTC 行情条断言无关的官方壳噪音；仍然 abort，只是不计为 fixture 出逃。
 * 行情 `/info` 与 WS 不在白名单，必须由 reference registry 明确认领。
 */
const BENIGN_HOST_PATTERNS: readonly RegExp[] = [
  /(^|\.)amplitude\.com$/,
  /(^|\.)cloudfront\.net$/,
  /(^|\.)coingecko\.com$/,
  /(^|\.)coinbase\.com$/,
  /(^|\.)privy\.io$/,
  /(^|\.)walletconnect\.com$/,
  /(^|\.)walletconnect\.org$/,
  /(^|\.)web3modal\.org$/,
  /(^|\.)statuspage\.io$/,
  /(^|\.)amazonaws\.com$/,
];

function isBenign(hostname: string): boolean {
  return BENIGN_HOST_PATTERNS.some((pattern) => pattern.test(hostname));
}

export interface ReferenceNetworkGuardHandle {
  readonly escapes: readonly string[];
  assertNoEscapes(): void;
}

export async function installReferenceNetworkGuard(
  page: Page,
): Promise<ReferenceNetworkGuardHandle> {
  const escapes = new Set<string>();

  await page.route("**/*", async (route) => {
    const request = route.request();
    let hostname: string;
    try {
      hostname = new URL(request.url()).hostname;
    } catch {
      await route.abort();
      return;
    }

    if (STATIC_HOSTS.has(hostname) && STATIC_RESOURCE_TYPES.has(request.resourceType())) {
      await route.continue();
      return;
    }
    if (
      STATIC_HOSTS.has(hostname) &&
      ABORTED_STATIC_NOISE.has(`${request.method()} ${new URL(request.url()).pathname}`)
    ) {
      await route.abort();
      return;
    }
    if (!isBenign(hostname)) escapes.add(`${request.method()} ${request.url()}`);
    await route.abort();
  });

  await page.routeWebSocket("**/*", async (socket) => {
    const url = socket.url();
    let hostname: string;
    try {
      hostname = new URL(url).hostname;
    } catch {
      await socket.close();
      return;
    }
    if (!isBenign(hostname)) escapes.add(`WS ${url}`);
    await socket.close();
  });

  return {
    get escapes() {
      return [...escapes];
    },
    assertNoEscapes() {
      if (escapes.size === 0) return;
      throw new Error(
        `FIXTURE_GAP: 官方页面有 ${escapes.size} 个动态请求未被 reference mock 认领：\n` +
          [...escapes].map((escape) => `  · ${escape}`).join("\n"),
      );
    },
  };
}
