import { expect, test } from "../fixtures/test";

/**
 * Boot Fallback（引导占位）：盖住「文档已到 / JS 未就绪」那段黑屏。
 *
 * 这一档只有 e2e 能证——占位的价值全在「一个字节的 JS 都还没执行」那一态，
 * 单测渲染组件只能证它长什么样，证不了它**到得够早**。
 *
 * ⚠️ **本闸能证什么、不能证什么**（别让闸名大过它能证的）：
 *   - 证：文档自带占位（`__root.tsx` 的 `ClientOnly` fallback 那一槽）+ 它真画得出来
 *     + 它**触发 FCP**（用例一）；证 JS 就绪后 i18n 门那一槽也渲占位（用例二）。
 *   - **不证**：`AppRoot` 里包 `Outlet` 的 `Suspense` 那一槽（路由 chunk 未到那一态本地
 *     几乎抓不住）。那一槽只有源码注释兜着，改动时靠 review。
 */
test.describe("Boot Fallback", { tag: "@smoke" }, () => {
  test("引导占位随文档到达，不依赖任何 JS 就能画出来，且触发 FCP", async ({ page }) => {
    const response = await page.request.get("/en-US/trade/ETH");
    expect(response.ok()).toBe(true);
    expect(await response.text()).toContain('data-testid="boot-fallback"');

    // fallback()（非 continue()）把非 script 请求交回 fixture 的 mock/网络兜底链。
    await page.route("**/*", (route) =>
      route.request().resourceType() === "script" ? route.abort() : route.fallback(),
    );
    await page.goto("/en-US/trade/ETH");

    await expect(page.getByTestId("boot-fallback")).toBeVisible();

    // 🔴 这条才是「禁纯 div 图形 / 禁淡入」的机器闸：两者都只是「可见」（Playwright 的
    // visible 是几何判定，opacity:0 照样算可见），但都**不产生 contentful paint**。
    // 断言 FCP 存在且紧贴 first-paint —— 实测淡入会把两者拉开约 490ms。
    const paint = await page.evaluate(() =>
      Object.fromEntries(
        performance.getEntriesByType("paint").map((entry) => [entry.name, entry.startTime]),
      ),
    );
    expect(paint["first-contentful-paint"]).toBeDefined();
    expect(paint["first-contentful-paint"]! - paint["first-paint"]!).toBeLessThan(50);
  });

  test("JS 已就绪但 i18n catalog 未到时，仍是占位而不是黑屏", async ({ page }) => {
    // Landing 静态导入 en-US / zh-CN；只拖住法语 lazy catalog，避免先卡在 JS 模块加载。
    // 这一槽若改回 `fallback={null}`，本用例会红（上一条用例不会）。
    await page.addInitScript(() => {
      localStorage.setItem("global", JSON.stringify({ state: { lang: "fr-FR" }, version: 0 }));
    });
    let releaseCatalog: () => void = () => undefined;
    const catalogHeld = new Promise<void>((resolve) => {
      releaseCatalog = resolve;
    });
    await page.route(/\/fr-FR\/messages\.po/, async (route) => {
      await catalogHeld;
      await route.fallback();
    });

    await page.goto("/fr-FR/trade/ETH");
    // 🔴 必须按 slot 断言：四个槽渲同一份标记，`getByTestId("boot-fallback")` 会被 SSR 那一槽
    // 先满足 → 即使 i18n 门渲 null 也绿（实测过，是假绿）。指名 i18n 槽才真的能红。
    await expect(page.locator('[data-boot-slot="i18n"]')).toBeVisible();

    releaseCatalog();
    await expect(page.getByTestId("boot-fallback")).toBeHidden();
  });
});
