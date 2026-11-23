import { chromium, type FullConfig } from "@playwright/test";

import { installAcrossBridgeMock } from "./mocks/acrossBridgeMock";
import { installAssetBrandingMock } from "./mocks/assetBrandingMock";
import { installHlMock } from "./mocks/hlMock";
import { installHyperEvmBalanceMock } from "./mocks/hyperEvmBalanceMock";
import { installNetworkGuard } from "./mocks/networkGuard";
import { installUserAuthOfflineMock } from "./mocks/userAuthOfflineMock";

/**
 * 确定性层的**预热 + 前提闸**（ADR-0050）。
 *
 * 预热：在跑 spec 前用真浏览器走一遍各主路由，触发 vite 的依赖重优化 + on-demand 客户端编译，
 * 避免第一个 spec 撞上冷编译而超时（flaky）。目标是 dev server，冷编译是其固有代价。
 *
 * ⚠️ 预热页**必须先装密闭网，再装 hlMock**：`DEV_AUTO_AUTH` 下 `DevAutoOnboard` 一进页面就自动
 * 连签到 TradingReady。只 mock HL 仍会让身份 SDK 等请求逃到真实网络，令门态受外部世界影响；
 * 两道边界都装齐后，预热才与 spec 一样封闭，也才谈得上「验证前提」。
 *
 * 前提闸：确定性层的登录态**完全**依赖 DEV_AUTO_AUTH 注入。它没生效时套件不报「没登录」，而是
 * 降级成未登录用户，最终由某条 spec 以 `expected "USDC", received "--"` 之类报出来——症状离根因
 * 隔三层。故此处**一次性响亮断言**，与 `fixtureRegistry` 的 `assertNoMissing` 同一套哲学：前提
 * 不满足就当场炸，不许伪装成业务断言失败。
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL =
    config.projects[0]?.use?.baseURL ?? process.env["E2E_BASE_URL"] ?? "http://127.0.0.1:7001";
  const GATE_ROUTE = "/en-US/trade/BTC";
  const routes = [
    GATE_ROUTE,
    "/en-US/trade/ETH",
    "/en-US/portfolio",
    "/en-US/vaults",
    "/en-US/outcomes",
    // Earn（Vaults / Staking / Lend 分 tab）是独立路由块：nightly 里它排在最前几条，冷编译常吃满首个断言。
    "/en-US/earn",
  ];

  const browser = await chromium.launch();
  const page = await browser.newPage();
  // 后端闸的正证（SIGLA-1843）：DEV_AUTO_AUTH 一进页就向 dev 后端的 API 发 SIWE challenge，
  // 记下它实际打到的 host——networkGuard 只能证「没打 remote」，这里证「打的是本地」。
  const challengeHosts = new Set<string>();
  page.on("request", (request) => {
    const url = URL.parse(request.url());
    if (url?.pathname.endsWith("/api/user/v1/auth/challenges")) challengeHosts.add(url.hostname);
  });
  const networkGuard = await installNetworkGuard(page, { appUrl: baseURL });
  await installAcrossBridgeMock(page);
  await installAssetBrandingMock(page);
  await installUserAuthOfflineMock(page);
  const hyperEvmBalanceMock = await installHyperEvmBalanceMock(page);
  const hlMock = await installHlMock(page);
  // 跳过 driver.js 引导（与 fixtures/test.ts 的 _pinUiState 同源，免遮罩干扰门禁断言）
  await page.addInitScript(() => {
    localStorage.setItem("tour.kline_settings_guide", '"true"');
  });

  try {
    for (const route of routes) {
      try {
        await page.goto(`${baseURL}${route}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
        // 等 vite 把该路由的 chunk 服务完（on-demand 编译落地），比裸 timeout 更贴切
        await page.waitForLoadState("networkidle").catch(() => undefined);
      } catch {
        // 预热尽力而为；某路由慢/失败不阻断，交给 spec 自身 + retry
      }
    }

    // ── 前提闸：确认自动登录确实到了 TradingReady（提交按钮 = 该门的可见信号）──
    await page.goto(`${baseURL}${GATE_ROUTE}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    try {
      await page.getByTestId("submit-order").waitFor({ state: "visible", timeout: 30_000 });
    } catch {
      throw new Error(
        [
          `确定性层前提未满足：自动登录没到 TradingReady（${GATE_ROUTE} 上无 submit-order）。`,
          "整套 e2e 的登录态都靠它，继续跑只会让各 spec 报出离根因三层的业务断言失败。排查：",
          "  1. dev server 是否带着 DEV_AUTO_AUTH=1 起的？playwright.config.ts 的 webServer.env",
          "     会注入（身份来自入库常量 e2e/devIdentity.ts，不读 .env.local）。",
          "  2. 若用了 E2E_NO_SERVER=1 或复用了已在跑的 dev server（reuseExistingServer），那个",
          "     server 可能是**没开自动登录**起的——关掉它，让 Playwright 自己拉起。",
        ].join("\n"),
      );
    }

    const nonLoopback = [...challengeHosts].filter((h) => h !== "localhost" && h !== "127.0.0.1");
    if (challengeHosts.size === 0 || nonLoopback.length > 0) {
      throw new Error(
        `确定性层前提未满足：dev 后端不是 local（SIWE challenge 打到 [${[...challengeHosts].join(", ")}]）。` +
          "webServer.env 应带 SIGLA_DEV_BACKEND=local（e2e/devIdentity.ts）；复用了按默认 remote 起的 dev server 就关掉它。",
      );
    }

    hlMock.assertNoMissing();
    hyperEvmBalanceMock.assertNoUnknownMethods();
    networkGuard.assertNoEscapes();
  } finally {
    await browser.close();
  }
}
