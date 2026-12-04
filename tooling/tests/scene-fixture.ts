import { expect, type Locator, type Page } from "@playwright/test";

export function terminalCanvas(scope: Page | Locator) {
  return scope.getByRole("region", { name: "Terminal screen" }).locator("canvas");
}

type SceneStage =
  | { until: "painted"; target: Locator; read: (canvas: Locator) => Promise<string>; text: string }
  | { until: "address"; url: string }
  | { until: "interactive"; target: Locator; url?: string };

/** 画布可见、地址提交和校尺完成各有独立的验收条件。 */
export async function waitForScene(page: Page, stage: SceneStage) {
  if ("url" in stage && stage.url) await expect(page).toHaveURL(stage.url);
  if (stage.until === "painted") {
    const canvas = terminalCanvas(stage.target);
    await expect(canvas).toBeVisible();
    await expect.poll(() => stage.read(canvas)).toContain(stage.text);
  }
  if (stage.until === "interactive") {
    // 全量套件并行时终端解析与软件渲染都在排队，等交接收口比单跑慢；交接自身有 10 s 失败期限。
    await expect(terminalCanvas(stage.target)).toBeVisible({ timeout: 15_000 });
    await expect(
      page.locator("[data-scene-handoff], .workspace-tree[data-scene-sizing]"),
    ).toHaveCount(0, { timeout: 15_000 });
    await expect(stage.target.getByRole("textbox", { name: "Terminal input" })).toBeEnabled();
  }
}

export async function openTerminalScene(page: Page, link: Locator) {
  const href = await link.getAttribute("href");
  if (!href) throw new Error("终端入口缺少地址。");
  const url = new URL(href, page.url()).href;
  await link.click();
  await waitForScene(page, { until: "interactive", target: page.locator("body"), url });
  return url;
}
