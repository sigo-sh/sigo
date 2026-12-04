import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";
import { Miniflare } from "miniflare";

import { webAssetConfig } from "./web-assets-config.ts";

// 动效基建（ADR-0010）：只托管 Web 静态构建，不带服务参数打开即「打开 Sigo」页，不需要账号服务。
// 全局配置按「减少动态效果」跑；这里另验默认偏好下特性包照常懒加载。

let webHost: Miniflare | undefined;
let webOrigin = "";

test.beforeAll(async () => {
  webHost = new Miniflare({
    modules: true,
    script: "export default { fetch(request, env) { return env.ASSETS.fetch(request); } };",
    assets: {
      directory: fileURLToPath(new URL("../../apps/web/dist", import.meta.url)),
      binding: "ASSETS",
      // 与官方站点同一份配置（读 apps/web/wrangler.jsonc）：path 路由对应不到文件时回退 SPA 壳。
      assetConfig: webAssetConfig(),
    },
    host: "127.0.0.1",
  });
  webOrigin = (await webHost.ready).origin;
});

test.afterAll(async () => {
  await webHost?.dispose();
});

/** 打开页面，返回特性包请求的状态码（没请求返回 undefined）和页面异常。 */
async function openWorkbench(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const features = page
    .waitForResponse((response) => /\/assets\/features-[^/]+\.js$/.test(response.url()), {
      timeout: 5000,
    })
    .then((response) => response.status())
    .catch(() => undefined);
  await page.goto(webOrigin);
  await expect(page.getByRole("heading", { name: "Open Sigo" })).toBeVisible();
  return { featuresStatus: await features, errors };
}

/** 在页面上放一个带过渡、循环动画和 spinner 的节点，读计算后的时长。 */
function computedTimings(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.transition = "opacity 200ms";
    probe.style.animation = "pulse 2s infinite";
    const spinner = document.createElement("div");
    spinner.className = "animate-spin";
    document.body.append(probe, spinner);
    const style = getComputedStyle(probe);
    return {
      transition: style.transitionDuration,
      animation: style.animationDuration,
      iterations: style.animationIterationCount,
      spinner: getComputedStyle(spinner).animationDuration,
    };
  });
}

test("减少动态效果：过渡和循环动画压到近乎 0、只跑一轮，spinner 照常转", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { featuresStatus, errors } = await openWorkbench(page);
  expect(featuresStatus).toBe(200);
  expect(errors).toEqual([]);
  expect(await computedTimings(page)).toEqual({
    transition: "1e-05s",
    animation: "1e-05s",
    iterations: "1",
    spinner: "1s",
  });
});

test("默认偏好：motion 特性包懒加载成功，CSS 动画保持设计时长", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const { featuresStatus, errors } = await openWorkbench(page);
  expect(featuresStatus).toBe(200);
  expect(errors).toEqual([]);
  expect(await computedTimings(page)).toEqual({
    transition: "0.2s",
    animation: "2s",
    iterations: "infinite",
    spinner: "1s",
  });
});
