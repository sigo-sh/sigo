import type { Page } from "@playwright/test";

/**
 * networkGuard —— 确定性层的**密闭网**（deny-by-default）。
 *
 * 起因（2026-07-21 侦查实证）：确定性层此前**只拦显式列出的那几个 URL**，没有兜底。任何没被
 * mock 的第三方请求会**静默打真实互联网**——实测在逃的至少有 `clob.polymarket.com/tick-size`、
 * `polygon-bor-rpc.publicnode.com`、`relayer-v2.polymarket.com/deployed`、`bridge.polymarket.com/*`、
 * `data-api.polymarket.com/positions|activity`。
 *
 * 🔴 **为什么这不是洁癖，是正确性问题**：确定性层的身份是 Hardhat 账户 #1（`devIdentity.ts`，
 * 全网公开的 key）。它派生出的 Polymarket 代理钱包 `0x5F4f…Ce6d` **在链上已被部署且授权拉满**
 * （实测 relayer 回 `{"deployed":true}`、pUSD allowance = max uint256）——是**陌生人**替我们做的，
 * 而 Polymarket 的授权走 relayer、**gasless**，故任何人都能零成本把它改回去。于是「门」的分支
 * 由外部世界决定：今天跑 `Ready`，明天可能跑 `NeedsEnableTrading`，**不报错，只是测了别的东西**。
 * 把网关死，链上事实才由夹具说了算。
 *
 * 机制：`page.route` 的 handler **按注册倒序匹配**（后注册的先被检查）⇒ 本兜底必须**最先注册**，
 * 具体 mock（hlMock / predictionMock）后注册才压得过它。
 *
 * 失败姿势照 `hlMock.assertNoMissing()`：不静默、teardown 响亮引爆并点名出逃的 URL。
 */

/**
 * 启动噪音白名单——与业务数据无关的第三方（分析 / 身份 SDK / 钱包目录 / 图床 / 字体）。
 * 这些照样**abort**（确定性层不出网），只是**不计为出逃**：它们不影响任何断言，
 * 把它们记进违规清单只会淹没真正的信号。
 */
const BENIGN_HOST_PATTERNS: readonly RegExp[] = [
  /(^|\.)fptls\.com$/,
  /(^|\.)fpnpmcdn\.net$/,
  /(^|\.)amazonaws\.com$/,
  /(^|\.)gstatic\.com$/,
  /(^|\.)googleapis\.com$/,
];

function isBenign(url: URL): boolean {
  if (BENIGN_HOST_PATTERNS.some((re) => re.test(url.hostname))) return true;
  // 官方 coin SVG 只是展示资源；精确限定 host + 单层 `/coins/*.svg`，不能让 HL API 逃过密闭网。
  return url.hostname === "app.hyperliquid.xyz" && /^\/coins\/[^/]+\.svg$/.test(url.pathname);
}

/**
 * 部署环境的 API / Bot Worker。dev server 落到 `SIGLA_DEV_BACKEND=remote`（默认值）时壳就打它们——
 * 多半是复用了本机按默认起的 dev server（reuseExistingServer）。glob 形态的 users mock 会把这类请求
 * 照样认领、断言照样绿，故按 host 单独记，**即使被 mock 认领也算出逃**（SIGLA-1843）。
 */
const DEPLOYED_BACKEND_HOSTS = new Set([
  "api.testnet.sigla.pro",
  "bot.testnet.sigla.pro",
  "api.sigla.pro",
  "bot.sigla.pro",
]);

/** installNetworkGuard 返回的 handle：暴露出逃清单供 fixture teardown 断言。 */
export interface NetworkGuardHandle {
  /** 出逃的请求（去重后的 `METHOD url`），benign 噪音不计入。 */
  readonly escapes: readonly string[];
  /** 有请求出逃则抛（fixture teardown 调用）。 */
  assertNoEscapes(): void;
}

export interface NetworkGuardOptions {
  /** 当前 Playwright 自管 Web 壳地址；只放行同 host:port 的 HTTP/WS。 */
  readonly appUrl: string;
}

export async function installNetworkGuard(
  page: Page,
  options: NetworkGuardOptions,
): Promise<NetworkGuardHandle> {
  const escapes = new Set<string>();
  const appAuthority = new URL(options.appUrl).host;

  // `page.on("request")` 早于路由分派、被 mock 认领的请求也会触发。
  page.on("request", (request) => {
    const host = URL.parse(request.url())?.hostname;
    if (host && DEPLOYED_BACKEND_HOSTS.has(host)) {
      escapes.add(
        `${request.method()} ${request.url()}（dev 后端是 remote：确定性层要 SIGLA_DEV_BACKEND=local，` +
          `关掉复用的 dev server 让 Playwright 按 e2e/devIdentity.ts 自己拉起）`,
      );
    }
  });

  // ── HTTP 兜底：非当前 Web 壳 host:port 一律 abort；非 benign 的记为出逃 ──
  await page.route("**/*", async (route) => {
    const request = route.request();
    let requestUrl: URL;
    try {
      requestUrl = new URL(request.url());
    } catch {
      await route.abort();
      return;
    }

    if (requestUrl.host === appAuthority) {
      await route.continue();
      return;
    }

    if (!isBenign(requestUrl)) {
      escapes.add(`${request.method()} ${request.url()}`);
    }
    await route.abort();
  });

  // ── WS 兜底：`page.route` 管不到 WebSocket，未被 routeWebSocket 认领的连接同样是出逃口 ──
  await page.routeWebSocket("**/*", async (ws) => {
    const url = ws.url();
    let socketUrl: URL;
    try {
      socketUrl = new URL(url);
    } catch {
      await ws.close();
      return;
    }
    if (socketUrl.host !== appAuthority && !isBenign(socketUrl)) {
      escapes.add(`WS ${url}`);
    }
    // 不连真服务端（默认行为即不转发），直接断开——由具体 mock 认领的连接走不到这里。
    await ws.close();
  });

  return {
    get escapes() {
      return [...escapes];
    },
    assertNoEscapes() {
      if (escapes.size === 0) return;
      throw new Error(
        `确定性层出网了（${escapes.size} 处）——这些请求没有被任何 mock 认领，会打真实互联网、\n` +
          `令测试结果由外部世界决定（见 networkGuard.ts 文件头的门态实证）。\n` +
          `修法：给它们补 mock，或确认是噪音后加进 BENIGN_HOST_PATTERNS：\n` +
          [...escapes].map((e) => `  · ${e}`).join("\n"),
      );
    },
  };
}
