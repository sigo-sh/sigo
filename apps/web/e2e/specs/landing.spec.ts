import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "../fixtures/test";

const ZH_CATALOG = fs.readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../src/locales/lingui/zh-CN/messages.po",
  ),
  "utf-8",
);

/**
 * 从 zh-CN catalog **现读**译文，⛔ 不在 spec 里抄第二份——抄了就会与 catalog 静默漂移：
 * 译者改了某条，闸还在量旧字符串，于是「zh 页是中文」变成假绿。
 * `^msgid` 锚点顺带跳过 `#~` 的 obsolete 条目；`msgstr ""` = 未译，运行时回落英文，这里同构。
 */
function zhTranslation(msgid: string): string {
  const escaped = msgid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matched = new RegExp(`^msgid "${escaped}"\\nmsgstr "(.*)"$`, "m").exec(ZH_CATALOG);
  expect(matched, `zh-CN catalog 里找不到 msgid "${msgid}"`).not.toBeNull();
  return matched?.[1] || msgid;
}

/**
 * `sigla.pro/` marketing landing（ADR-0098）：单屏 hero + canvas 山脊线地形（设计稿 `web-home`）。
 *
 * ⚠️ **本闸能证什么、不能证什么**：
 *   - 证：`/` 不再 redirect、渲得出 landing；CTA / 导航落最终路径；`/{locale}` 与 app 深链行为不变；
 *     canvas 岛真挂载并去取行情，取不到时静默降级。
 *   - **不证**：产物里到底有没有真实 hero 文案（= SSG 是否还活着）。那件事 CSR 也满足，
 *     浏览器里看不出区别 —— 归 `scripts/assert-landing-prerender.mjs` 那道产物层构建门。
 *   - **不证**：canvas 上画了什么（标签文字在位图里，DOM 断不到）；地形与标签的视觉归 `verify` 截图。
 *
 * 水合完成信号 = `landing-terrain`（canvas 岛是 `ClientOnly`，只在客户端挂载后才出现）。
 */
test.describe("landing", () => {
  test("`/` 渲染 landing 而不是 redirect 进交易终端", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("landing-page")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Your personal");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("AI trading agent.");
  });

  /**
   * landing → app 的 **locale 连续性 + 最终路径**（SIGLA-358）。
   *
   * 🔴 crux 是 **`href` 本身**，不是点完落在哪：点完的 URL 对「中转一次再重定向」和「一步到位」
   * 是同一个值（redirect 带 `replace: true`，连历史记录都不留）⇒ 只断落点必然假绿。
   */
  for (const { path: landingPath, locale } of [
    { path: "/", locale: "en-US" },
    { path: "/zh-CN", locale: "zh-CN" },
  ]) {
    test(`${landingPath} 的每个入口都直指最终路径，不经 locale-root 中转`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(landingPath);

      const expected: Record<string, string> = {
        "landing-nav-agent": `/${locale}/bot`,
        "landing-nav-trade": `/${locale}/trade/ETH`,
        "landing-nav-app": `/${locale}/pair`,
        "landing-launch-cta": `/${locale}/bot`,
        "landing-download-cta": `/${locale}/pair`,
      };
      for (const [testId, href] of Object.entries(expected)) {
        await expect(page.getByTestId(testId), testId).toHaveAttribute("href", href);
      }
      // 反向：`/{locale}` 根这种「还要再跳一次」的中转站不许被任何链接指着。
      await expect(page.locator(`a[href="/${locale}"]`)).toHaveCount(0);
      await expect(page.locator('a[href="/en-US"]')).toHaveCount(0);
    });

    test(`${landingPath} 点 Launch App 直接进 ${locale} Bot 首页`, async ({ page }) => {
      await page.goto(landingPath);

      await page.getByTestId("landing-launch-cta").click();

      await expect(page).toHaveURL(new RegExp(`/${locale}/bot$`));
      await expect(page.getByTestId("bot-page")).toBeVisible();
    });
  }

  test("Download App 落手机 App 配对页", async ({ page }) => {
    await page.goto("/");

    await page.getByTestId("landing-download-cta").click();

    await expect(page).toHaveURL(/\/en-US\/pair$/);
  });

  test("结构照稿：顶栏 / hero 文案 / 两枚 CTA / 底部风险声明，且无占位死链", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    await expect(page.getByRole("banner")).toContainText("Sigla");
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
    await expect(page.getByTestId("landing-hero")).toContainText("Live on Hyperliquid");
    await expect(page.getByTestId("landing-hero")).toContainText(
      "It researches, watches the market and trades within the limits you set.",
    );
    await expect(page.getByTestId("landing-launch-cta")).toHaveText("Launch App");
    await expect(page.getByTestId("landing-download-cta")).toHaveText("Download App");
    await expect(page.getByTestId("landing-footer")).toContainText("substantial risk of loss");
    await expect(page.getByTestId("landing-footer")).toContainText("© 2026 Sigla");
    // 全页不许有 href="#" 这类占位死链（品牌 logo 锚的是 `#top`，不在此列）。
    await expect(page.locator('a[href="#"]')).toHaveCount(0);
  });

  test("canvas 地形挂载，并向 HL /info 取行情标签数据", async ({ page }) => {
    const infoRequest = page.waitForRequest(
      (request) =>
        request.url().endsWith("/info") && (request.postData() ?? "").includes("metaAndAssetCtxs"),
    );
    await page.goto("/");

    await expect(page.getByTestId("landing-terrain")).toBeVisible();
    await infoRequest;
  });

  test("行情取不到时静默降级：页面其余部分照常，不冒错误", async ({ page }) => {
    await page.route("**/info", (route) => route.abort());
    await page.goto("/");

    await expect(page.getByTestId("landing-terrain")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Your personal");
    await expect(page.getByTestId("landing-launch-cta")).toBeVisible();
    await expect(page.getByTestId("landing-footer")).toBeVisible();
  });

  test("主题切换写 sigla-theme（与 app 同一个 key），且水合不把主题抹掉", async ({ page }) => {
    await page.goto("/");

    await page.getByTestId("landing-theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const stored = await page.evaluate(() => localStorage.getItem("sigla-theme"));
    expect(JSON.parse(stored ?? "{}")).toMatchObject({ state: { theme: "light" } });

    await page.getByTestId("landing-theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // 🔴 水合会抹掉 `__root.tsx` 的 THEME_BOOTSTRAP 打的 data-theme/.dark（实测），landing 走在
    // AppRoot 之外、没人替它重打就会整页退回浅色。裸 goto 后立刻断言是**假绿**——那一刻还没水合。
    // 先等 canvas 岛（客户端挂载的产物）证明水合真跑完，再断主题还在。
    await page.reload();
    await expect(page.getByTestId("landing-terrain")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveClass(/dark/);
  });

  test("窄屏（390，照稿 720px 断点内）：导航收起，hero / CTA / 风险声明在首屏且不横向溢出", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeHidden();
    await expect(page.getByTestId("landing-locale-switch")).toBeVisible();
    await expect(page.getByTestId("landing-theme-toggle")).toBeVisible();
    await expect(page.getByTestId("landing-launch-cta")).toBeInViewport();
    await expect(page.getByTestId("landing-footer")).toBeInViewport();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });

  test("`/{locale}` 根与 app 深链行为不变", async ({ page }) => {
    await page.goto("/en-US");
    await expect(page).toHaveURL(/\/en-US\/bot/);
    await expect(page.getByTestId("landing-page")).toHaveCount(0);

    await page.goto("/en-US/trade/BTC");
    await expect(page.getByTestId("create-order-panel")).toBeVisible();
    await expect(page.getByTestId("landing-page")).toHaveCount(0);
  });

  /**
   * 已发布的非默认 landing locale（SIGLA-357）。
   *
   * ⚠️ dev 没有 Worker：生产上 `/` 由 Worker rewrite 到 `/landing/` 产物、`/en-US` 308 归一回 `/`，
   * 这里跑的是同一套**客户端**路由决策（判据 `landingRouteLocale.ts` 两边共用）。
   * 🔴 **`<html lang>` 在这里断不了**（实测）：dev SSR 出的是 SPA 壳，服务端写下 `lang="en"`，
   * React 水合后不再回补——归产物层的 `scripts/assert-landing-prerender.mjs` 逐 locale 钉住。
   */
  test.describe("zh-CN landing", () => {
    test("语言切换是下拉：列出全部 Supported Locale（母语写法），当前项被选中", async ({
      page,
    }) => {
      await page.goto("/");
      await page.getByTestId("landing-locale-switch").click();

      await expect(page.getByTestId("landing-locale-option-en-US")).toHaveText("English");
      await expect(page.getByTestId("landing-locale-option-zh-CN")).toHaveText("简体中文");
      // 与 app 内 LangSwitch 同一份名单——未发布 landing 的语言也在列。
      for (const locale of ["zh-TW", "ja-JP", "ko-KR", "ru-RU"]) {
        await expect(page.getByTestId(`landing-locale-option-${locale}`)).toBeVisible();
      }
      await expect(page.getByTestId("landing-locale-option-en-US")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(page.getByTestId("landing-locale-option-zh-CN")).toHaveAttribute(
        "aria-checked",
        "false",
      );
    });

    test("选已发布的简体中文才导航，落 /zh-CN 并出中文正文", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Your personal");

      await page.getByTestId("landing-locale-switch").click();
      await page.getByTestId("landing-locale-option-zh-CN").click();

      await expect(page).toHaveURL(/\/zh-CN$/);
      await expect(page.getByTestId("landing-page")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        zhTranslation("Your personal"),
      );
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        zhTranslation("AI trading agent."),
      );
      // 反向：英文源文案一个字都不许留在中文页上（SIGLA-535 点名的语言错配形态）。
      await expect(page.getByRole("heading", { level: 1 })).not.toContainText("Your personal");
      await expect(page.getByTestId("landing-terrain")).toBeVisible();

      // 切回 English → 裸根。
      await page.getByTestId("landing-locale-switch").click();
      await page.getByTestId("landing-locale-option-en-US").click();
      await expect(page).toHaveURL(/\/$/);
    });

    test("选未发布 landing 的语言：不伪造 landing，直接进该语言 app 首页", async ({ page }) => {
      await page.goto("/");

      await page.getByTestId("landing-locale-switch").click();
      await page.getByTestId("landing-locale-option-ja-JP").click();

      await expect(page).toHaveURL(/\/ja-JP\/bot$/);
      await expect(page.getByTestId("landing-page")).toHaveCount(0);
    });

    test("直接访问 /zh-CN：中文文案 / 风险声明 / 无障碍文案齐全，CTA 落中文 app", async ({
      page,
    }) => {
      await page.goto("/zh-CN");

      await expect(page.getByTestId("landing-launch-cta")).toHaveText(zhTranslation("Launch App"));
      await expect(page.getByTestId("landing-download-cta")).toHaveText(
        zhTranslation("Download App"),
      );
      await expect(page.getByTestId("landing-footer")).toContainText(
        zhTranslation("Trading perpetual futures involves substantial risk of loss."),
      );
      await expect(page.getByTestId("landing-theme-toggle")).toHaveAttribute(
        "aria-label",
        zhTranslation("Toggle theme"),
      );
      await expect(page.getByTestId("landing-locale-switch")).toHaveAttribute(
        "aria-label",
        zhTranslation("Switch language"),
      );

      // 🔴 中文 landing 的转化路径落**中文** app（SIGLA-358 之前恒落 `/en-US`）。
      await page.getByTestId("landing-launch-cta").click();
      await expect(page).toHaveURL(/\/zh-CN\/bot$/);
    });

    test("/zh-CN 上主题切换照常", async ({ page }) => {
      await page.goto("/zh-CN");

      await page.getByTestId("landing-theme-toggle").click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await page.getByTestId("landing-theme-toggle").click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    });

    test("未发布的 locale root 不变成 landing，仍进 app", async ({ page }) => {
      // zh-TW 有 catalog、也是 Supported Locale，但不在发布清单里 ⇒ 不许有 landing
      // （「catalog 非空就推断资格」正是 ADR-0105 决策 2 否掉的推断路径）。
      await page.goto("/zh-TW");
      await expect(page).toHaveURL(/\/zh-TW\/bot/);
      await expect(page.getByTestId("landing-page")).toHaveCount(0);

      await page.goto("/zh-CN/portfolio");
      await expect(page.getByTestId("landing-page")).toHaveCount(0);
    });
  });

  test.describe("浏览器语言不触发自动跳转", () => {
    test.use({ locale: "zh-CN" });

    test("Accept-Language 是中文时 `/` 仍留在英文 landing", async ({ page }) => {
      await page.goto("/");

      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Your personal");
      await expect(page.getByTestId("landing-locale-switch")).toBeVisible();
    });
  });
});
