/**
 * 场景：已部署 testnet 的匿名只读冒烟，供 release 管线当「上线后回退判据」调用
 * （ADR-0316 §5、ADR-0318 §4.6）。确定性冒烟依赖 vite dev + `DEV_AUTO_AUTH`，跑不了已部署构建，
 * 故单开这一层：不登录、无钱包、零 mock，打真实部署环境。
 *
 * 前置：testnet 已部署（`SIGLA_STAGING_URL`，默认 https://testnet.sigla.pro）；
 *       可选 `EXPECTED_RELEASE`（release.yml 传入）与 `SIGLA_STAGING_API_URL` / `SIGLA_STAGING_BOT_URL`。
 * 动作：匿名打开首页与 `/trade/BTC`，切到 Trades 页签；再直连 api / bot 的 `/version`。
 * 断言：两页加载完成、无错误边界、无未捕获异常；BTC mark 价 / 盘口至少一档 / 最近成交至少一条
 *       在 30 秒内出数；`/version` 回 `ok: true` 且（有 release 时）与 `EXPECTED_RELEASE` 一致；
 *       全程零 `/exchange` 请求（`READ_ONLY_VIOLATION`）、未串网（`ENVIRONMENT_MISMATCH`）。
 * 安全/清理：只读。无签名、无写链、无登录；context 随用例销毁。
 *
 * 红证开关（只为证明判据真的会红，默认关闭；都不出网）：
 * - `SIGLA_SMOKE_INJECT_EXCHANGE=1`：页面内自造一次 `/exchange` 请求（`page.route` abort）→ `READ_ONLY_VIOLATION`。
 * - `SIGLA_SMOKE_INJECT_FOREIGN_NETWORK=1`：往网络审计里塞一条 mainnet 观测记录 → `ENVIRONMENT_MISMATCH`。
 *   （不从页面真打 mainnet：testnet 的 CSP `connect-src` 会先拦掉，请求根本发不出去。）
 */
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

import {
  exchangeRequestIn,
  hasExpectedNetworkHost,
  hostnamesOf,
  missingNetworkMessage,
  readOnlyViolationMessage,
  wrongNetworkHost,
  wrongNetworkMessage,
  type AuditedRequest,
} from "../live-parity/networkAudit";
import { SMOKE_WAIT_MS } from "./smokeBudget";
import {
  readVersionProbe,
  resolveSmokeTargets,
  SIGLA_MAINNET_BACKEND_HOSTS,
  versionUrl,
  type VersionProbe,
} from "./smokeTargets";

const targets = resolveSmokeTargets(process.env);
const INJECT_EXCHANGE = process.env["SIGLA_SMOKE_INJECT_EXCHANGE"] === "1";
const INJECT_FOREIGN_NETWORK = process.env["SIGLA_SMOKE_INJECT_FOREIGN_NETWORK"] === "1";
const MAINNET_INFO_URL = "https://api.hyperliquid.xyz/info";
const TESTNET_EXCHANGE_URL = "https://api.hyperliquid-testnet.xyz/exchange";

interface NetworkAudit {
  readonly requests: AuditedRequest[];
  readonly websocketUrls: string[];
}

function monitorNetwork(page: Page): NetworkAudit {
  const requests: AuditedRequest[] = [];
  const websocketUrls: string[] = [];
  page.on("request", (request) => {
    requests.push({ method: request.method(), url: request.url() });
  });
  page.on("websocket", (socket) => {
    websocketUrls.push(socket.url());
  });
  return { requests, websocketUrls };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function gotoDeployed(page: Page, path: string): Promise<void> {
  const url = new URL(path, targets.web).toString();
  try {
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: SMOKE_WAIT_MS.navigation,
    });
    if (response && !response.ok()) throw new Error(`HTTP ${response.status()}`);
  } catch (error) {
    throw new Error(`SIGLA_ENV_FAILURE: ${url} 无法加载：${errorMessage(error)}`);
  }
}

/**
 * 真实会渲染的三种错误 fallback（路由没配 errorComponent / defaultErrorComponent）：
 * - AppRoot 的 `ErrorBoundary FallbackComponent={CommonError}`：路由组件渲染期抛错 → `error-boundary`。
 * - ChartErrorBoundary 的局部降级（`@sigla/widgets`）→ `chart-error-fallback`。
 * - TanStack Router 自带的 `ErrorComponent`：loader 报错（match.status=error）与 RouterProvider 的
 *   全局 CatchBoundary（AppRoot 之上）用它；无 testid、文案写死英文，只能按它的固定标题认。
 */
function errorFallbacks(page: Page) {
  return page
    .locator('[data-testid="error-boundary"], [data-testid="chart-error-fallback"]')
    .or(page.getByText("Something went wrong!", { exact: true }));
}

async function expectNoErrorBoundary(page: Page, where: string): Promise<void> {
  // 负向断言天生会赛跑：调用点必须已经等到该页的正向信号，再断言错误边界缺席（e2e/README.md 写 spec 工作流第 7 条）。
  expect(await errorFallbacks(page).count(), `${where} 命中了错误边界`).toBe(0);
}

async function probeVersion(
  request: APIRequestContext,
  baseUrl: string,
  label: "api" | "bot",
): Promise<{ readonly url: string; readonly probe: VersionProbe }> {
  const url = versionUrl(baseUrl);
  let response;
  try {
    response = await request.get(url, { timeout: SMOKE_WAIT_MS.versionProbe });
  } catch (error) {
    throw new Error(`SIGLA_ENV_FAILURE: ${label} ${url} 请求失败：${errorMessage(error)}`);
  }
  const body: unknown = await response.json().catch(() => undefined);
  return { url, probe: readVersionProbe(response.status(), body) };
}

/**
 * 判 release：`pending` 打标记跳过（不写假绿），`invalid` 直接红。
 */
function expectVersionMatchesRelease(
  label: "api" | "bot",
  probe: VersionProbe,
  testInfo: TestInfo,
): void {
  if (probe.status === "pending") {
    // list reporter 不渲染 annotations，同时打一行日志：release.yml 的日志里要能直接看到「这条没过」。
    console.warn(`PENDING_VERSION_ENDPOINT: ${label} /version —— ${probe.reason}`);
    testInfo.annotations.push({
      type: "PENDING_VERSION_ENDPOINT",
      description: `${label} /version：${probe.reason}`,
    });
    return;
  }
  if (probe.status === "invalid") {
    throw new Error(`SIGLA_ENV_FAILURE: ${label} /version 响应非法：${probe.reason}`);
  }
  if (targets.expectedRelease !== undefined) {
    expect(probe.release, `${label} /version 的 release 与 EXPECTED_RELEASE 不一致`).toBe(
      targets.expectedRelease,
    );
    return;
  }
  expect(probe.release.length, `${label} /version 的 release 为空`).toBeGreaterThan(0);
}

/** 红证开关：自造一次 `/exchange` 请求（route abort ⇒ 不出网），只为验证判据会红。 */
async function injectExchangeRedProof(page: Page): Promise<void> {
  if (!INJECT_EXCHANGE) return;
  await page.route("**/exchange", (route) => route.abort());
  await page.evaluate(
    async (url) =>
      fetch(url, { method: "POST", body: "{}" }).catch(() => {
        /* 故意失败：只要请求被发出并被网络审计记录 */
      }),
    TESTNET_EXCHANGE_URL,
  );
}

/**
 * 红证开关：自造一条 mainnet 观测记录，只为验证 `ENVIRONMENT_MISMATCH` 判据会红。
 *
 * 不从页面真的去请求 mainnet：testnet 的 CSP `connect-src` 不含 mainnet host，浏览器会先拦掉，
 * 请求根本不会发生。这里直接往审计列表塞一条记录——零出网，走的是与「真串网」完全相同的判据分支。
 */
function injectForeignNetworkRedProof(audit: NetworkAudit): void {
  if (!INJECT_FOREIGN_NETWORK) return;
  audit.requests.push({ method: "GET", url: MAINNET_INFO_URL });
}

test("已部署 testnet 匿名只读冒烟：两页启动干净、BTC 行情出数、零写接口", async ({
  browser,
  request,
}, testInfo) => {
  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const audit = monitorNetwork(page);
  // 「未捕获异常」= 浏览器 pageerror（真抛出且无人接）；console.error 只作诊断，避免第三方噪声误红。
  const uncaughtErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => uncaughtErrors.push(errorMessage(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  // 报告随进度填：失败时也照实落盘（走到哪一步、拿到了什么），不只在绿路径产出。
  const pages: { home: string; trade: string } = { home: "not-reached", trade: "not-reached" };
  const version: {
    api?: { readonly url: string; readonly probe: VersionProbe };
    bot?: { readonly url: string; readonly probe: VersionProbe };
  } = {};
  let failure: string | undefined;

  try {
    // 1. 首页启动干净
    await gotoDeployed(page, "/");
    await expect(page.getByTestId("landing-page")).toBeVisible({
      timeout: SMOKE_WAIT_MS.pageReady,
    });
    await expectNoErrorBoundary(page, "首页");
    pages.home = "loaded-clean";

    // 2. 交易页启动干净，且行情在 30 秒内出数
    await gotoDeployed(page, "/trade/BTC");
    await expect(page.getByTestId("market-header")).toBeVisible({
      timeout: SMOKE_WAIT_MS.pageReady,
    });
    await expectNoErrorBoundary(page, "/trade/BTC");
    pages.trade = "loaded-clean";

    const markPrice = page.getByTestId("market-mark-price");
    await expect(markPrice, "BTC 永续 mark 价未在 30 秒内出数").toHaveText(/\d/, {
      timeout: SMOKE_WAIT_MS.dataArrival,
    });
    await expect(markPrice, "BTC 永续 mark 价仍是占位符").not.toHaveText(/^—$/, {
      timeout: SMOKE_WAIT_MS.followUp,
    });

    const orderBookRow = page.getByTestId("order-book-row").first();
    await expect(orderBookRow, "BTC 盘口未在 30 秒内出现任何一档").toBeVisible({
      timeout: SMOKE_WAIT_MS.dataArrival,
    });
    const orderBookPrice = orderBookRow.getByTestId("order-book-price");
    await expect(orderBookPrice, "盘口首档价格不是数字").toHaveText(/\d/, {
      timeout: SMOKE_WAIT_MS.followUp,
    });

    await page.getByTestId("tab-trades").click();
    const recentTradeRow = page.getByTestId("recent-trade-row").first();
    await expect(recentTradeRow, "最近成交未在 30 秒内出现任何一条").toBeVisible({
      timeout: SMOKE_WAIT_MS.dataArrival,
    });
    const recentTradePrice = recentTradeRow.getByTestId("recent-trade-price");
    await expect(recentTradePrice, "最近成交首条价格不是数字").toHaveText(/\d/, {
      timeout: SMOKE_WAIT_MS.followUp,
    });

    // 3. /version：api 与 bot 都要回本次 release（端点未上线 ⇒ PENDING_VERSION_ENDPOINT，不算绿）
    version.api = await probeVersion(request, targets.api, "api");
    version.bot = await probeVersion(request, targets.bot, "bot");
    expectVersionMatchesRelease("api", version.api.probe, testInfo);
    expectVersionMatchesRelease("bot", version.bot.probe, testInfo);

    await injectExchangeRedProof(page);
    injectForeignNetworkRedProof(audit);

    // 4. 零写接口 + 5. 环境是 testnet（含 Sigla mainnet 后端与任意 mainnet HL 子域）
    const exchangeRequest = exchangeRequestIn(audit.requests);
    expect(exchangeRequest, readOnlyViolationMessage("Sigla", exchangeRequest)).toBeUndefined();

    const hostnames = hostnamesOf(audit.requests, audit.websocketUrls);
    const wrongHost = wrongNetworkHost(hostnames, "testnet", {
      foreignHosts: SIGLA_MAINNET_BACKEND_HOSTS,
      anyMainnetHlSubdomain: true,
    });
    expect(wrongHost, wrongNetworkMessage("Sigla", "testnet", wrongHost)).toBeUndefined();
    expect(
      hasExpectedNetworkHost(hostnames, "testnet"),
      missingNetworkMessage("Sigla", "testnet"),
    ).toBe(true);

    // 未捕获异常最后判：此时两页都已沉降
    expect(uncaughtErrors, `页面出现未捕获异常：\n${uncaughtErrors.join("\n")}`).toEqual([]);
  } catch (error) {
    failure = errorMessage(error);
    throw error;
  } finally {
    // 证据先落盘再关 context：红的时候截图 / 报告也要在，且抢在 close 之前（否则页面已没了）。
    // 取证自身出错只记一行，不盖掉真正的失败原因。
    try {
      const screenshot = await page.screenshot({
        fullPage: false,
        timeout: SMOKE_WAIT_MS.evidence,
      });
      await testInfo.attach("trade-btc.png", { body: screenshot, contentType: "image/png" });
    } catch (error) {
      console.warn(`[deployed-smoke] 证据截图失败：${errorMessage(error)}`);
    }
    const hostnames = hostnamesOf(audit.requests, audit.websocketUrls);
    const report = {
      targets,
      outcome: failure === undefined ? "passed" : "failed",
      failure,
      pages,
      version,
      network: {
        requests: audit.requests.length,
        websocketUrls: audit.websocketUrls,
        hostnames: [...new Set(hostnames)].sort(),
      },
      consoleErrors,
      uncaughtErrors,
    };
    await testInfo.attach("deployed-smoke.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    // 附件在「跑绿」时会被 Playwright 清掉（只在失败时随 trace 保留），故摘要同时进日志：
    // 绿红都要能从 run log 读出目标、走到哪一步、版本探测结果与请求 host。
    process.stdout.write(`[deployed-smoke] ${JSON.stringify(report)}\n`);
    await context.close();
  }
});
