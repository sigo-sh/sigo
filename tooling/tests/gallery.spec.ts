import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";

import {
  GALLERY_ENTRIES,
  GALLERY_THEMES,
  galleryPath,
  type GalleryId,
  type GalleryTheme,
} from "../../apps/web/src/gallery/catalog.ts";
import { GALLERY_NOW } from "../../apps/web/src/gallery/fixtures.ts";
import { KNOWN_VIOLATIONS } from "./gallery-known-violations.ts";
import { galleryOrigin } from "./gallery-server.ts";

// 组件 Gallery 截图回归与 axe（SIGO-136）。守两类回归：
// 1. 组件视觉被意外改动（token 引用、class、结构）——逐页 toHaveScreenshot 对比基线；
// 2. 可访问性回退——每页跑 axe，WCAG 2.x A/AA 零违规（已登记的存量违规见 gallery-known-violations.ts）。
// Gallery 只用固定 fixture，页面时钟钉死，字体随包加载，动画由 reducedMotion 与截图选项压掉。
// 截图基线按平台分两套：macOS 本机生成 *-web-darwin.png；CI 与 docker 用 Playwright 官方镜像
// （linux/amd64）生成 *-web-linux.png。linux 比对只在显式设置 SIGO_GALLERY_SCREENSHOTS=linux 时
// 开启，避免宿主 linux 开发机误比；其他平台或未设置时只跑 axe。生成方式见 design-system skill。

const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
// 平台后缀由 Playwright 的默认 snapshotPathTemplate 加到文件名上（-web-darwin / -web-linux），
// 这里只决定当前运行要不要比对截图。
const SCREENSHOT_PLATFORM =
  process.platform === "darwin"
    ? "darwin"
    : process.platform === "linux" && process.env.SIGO_GALLERY_SCREENSHOTS === "linux"
      ? "linux"
      : undefined;
// 逐页允许的差异像素数，默认 0。Popover 的旋转箭头边缘抗锯齿偶发 3 像素抖动（15 次重跑 1 次），
// 只给这一页留 8 像素余量；改 token 或样式引起的差异远大于此。
const SCREENSHOT_TOLERANCE: Partial<Record<GalleryId, number>> = { popover: 8 };

test.use({
  baseURL: galleryOrigin,
  viewport: { width: 1024, height: 768 },
  deviceScaleFactor: 1,
  locale: "en-US",
  timezoneId: "UTC",
  // 截图基线是软件光栅（SwiftShader）出的：不吃 playwright.config.ts 给终端用例开的 GPU 开关（SIGO-192），
  // 否则 GPU 合成的抗锯齿差一两个像素，逐像素比较必挂。
  launchOptions: { args: [] },
});

// axe 结果从页面传回，按外部输入收窄；只取断言用到的字段。
const axeViolationsSchema = z.array(
  z.object({
    id: z.string(),
    impact: z.string().nullable(),
    help: z.string(),
    nodes: z.array(
      z.object({ target: z.array(z.unknown()), failureSummary: z.string().optional() }),
    ),
  }),
);

async function axeViolations(page: Page, entry: GalleryId, theme: GalleryTheme) {
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async (tags) => {
    const { axe } = window as unknown as {
      axe: { run: (context: Document, options: unknown) => Promise<{ violations: unknown[] }> };
    };
    const result = await axe.run(document, { runOnly: { type: "tag", values: tags } });
    return result.violations;
  }, AXE_TAGS);
  return axeViolationsSchema
    .parse(violations)
    .filter(
      ({ id, nodes }) =>
        !KNOWN_VIOLATIONS.some(
          (known) =>
            known.entry === entry &&
            known.rule === id &&
            known.themes.includes(theme) &&
            nodes.length <= known.nodes,
        ),
    )
    .map(({ id, impact, help, nodes }) => ({
      id,
      impact,
      help,
      nodes: nodes.map(
        ({ target, failureSummary }) => `${target.join(" ")} — ${failureSummary ?? ""}`,
      ),
    }));
}

async function openEntry(
  page: Page,
  id: GalleryId,
  open: "click" | "contextmenu" | undefined,
  theme: GalleryTheme,
) {
  await page.clock.setFixedTime(GALLERY_NOW);
  await page.goto(galleryPath(id, theme));
  await expect(page.locator(`[data-gallery-entry="${id}"]`)).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const trigger = page.locator("[data-gallery-trigger]");
  if (open === "click") await trigger.getByRole("button").first().click();
  if (open === "contextmenu") await trigger.click({ button: "right" });
  // 有限时长的进出场动画（减少动态效果下近乎 0）跑完（spinner 这类无限循环不等），浮层定位、ResizeObserver 回写在随后两帧落定。
  await page.evaluate(async () => {
    const finite = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    // 被取消的动画 finished 会以 AbortError 拒绝，视同已结束。
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
}

/**
 * 页面定住：隔两帧后没有在跑的有限时长动画或过渡。主题在首帧之后才落到根元素时，文字颜色会起一段过渡
 * （减少动态效果下近乎 0，但要等下一帧才结束），openEntry 等动画时它还没开始。spinner 这类无限循环不等。
 */
function pageSettled(page: Page) {
  return page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    return !document
      .getAnimations()
      .some(
        (animation) =>
          animation.playState !== "finished" &&
          animation.effect?.getComputedTiming().endTime !== Infinity,
      );
  });
}

for (const entry of GALLERY_ENTRIES) {
  const open = "open" in entry ? entry.open : undefined;
  for (const theme of GALLERY_THEMES) {
    test(`Gallery ${entry.title} (${theme}) matches snapshot with zero axe violations`, async ({
      page,
    }) => {
      await openEntry(page, entry.id, open, theme);

      // 先截图：toHaveScreenshot 会等到连续两帧一致，页面定住后再跑 axe，
      // 避免轮播、分栏、浮层还在落位时 axe 取到错位的背景色。
      if (process.platform === SCREENSHOT_PLATFORM) {
        await expect(page).toHaveScreenshot(`${entry.id}-${theme}.png`, {
          fullPage: true,
          animations: "disabled",
          caret: "hide",
          scale: "css",
          maxDiffPixels: SCREENSHOT_TOLERANCE[entry.id] ?? 0,
        });
      } else {
        // 不比截图的平台（Linux CI）没有 toHaveScreenshot 的「两帧一致」等待，同样等页面定住再跑 axe：
        // 否则 axe 可能量到主题切换过渡开头的浅色主题文字色。
        await expect.poll(() => pageSettled(page)).toBe(true);
      }

      expect(await axeViolations(page, entry.id, theme)).toEqual([]);
    });
  }
}

test("PaneCard exposes current surface to body: focused surface-card, unfocused surface-card-dim (decision 0023)", async ({
  page,
}) => {
  await openEntry(page, "pane-card", undefined, "dark");
  const { cards, tokens } = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const read = (name: string) => root.getPropertyValue(name).trim();
    return {
      cards: [...document.querySelectorAll<HTMLElement>('[data-slot="pane-card"]')]
        .slice(0, 2)
        .map((card) => ({
          focused: card.dataset["focused"],
          surface: getComputedStyle(card).getPropertyValue("--pane-card-surface").trim(),
        })),
      tokens: { card: read("--surface-card"), dim: read("--surface-card-dim") },
    };
  });
  expect(cards).toEqual([
    { focused: "true", surface: tokens.card },
    { focused: "false", surface: tokens.dim },
  ]);
});
