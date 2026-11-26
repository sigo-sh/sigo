import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { startAccountSite, type AccountSite } from "./account-fixture.ts";
import { startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";

// DeskAppearance（SIGO-88）：「外观」页切到紧凑后根元素 data-density=compact，工作台侧栏 Space 行变矮；
// 主题手动选浅色后根元素去掉 dark class，重开窗口仍按存下的外观显示。
// 行高期望来自画板（Main 的 Space 行 28px；紧凑按 4px 网格降一档到 24px），不读实现里的 token。

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;
const cores: Awaited<ReturnType<typeof startCore>>[] = [];

test.afterEach(async () => {
  await app?.close();
  await site?.dispose();
  await Promise.allSettled(cores.splice(0).map((core) => core.stop()));
  if (root) rmSync(root, { recursive: true, force: true });
  app = undefined;
  site = undefined;
  root = undefined;
});

const workbench = "sigo-local://workbench/";

test("外观页切到紧凑后侧栏行变矮，选浅色后去掉 dark，重开仍保留", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !process.env.SIGO_TEST_HC,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(90_000);
  root = mkdtempSync("/tmp/hbda-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  cores.push(await startCore(join(root, "a"), "probe", join(root, "herdr-core", "core-a.sock")));
  site = await startAccountSite();
  app = await launchDesktop(root, site.service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });

  // 建一个 Space，侧栏 Spaces 段出现一行。
  await window.getByLabel("Layout name").fill("Agents");
  await window.getByRole("button", { name: "New space" }).click();
  const spaceRow = window.locator('[data-slot="space-row"]').first();
  await expect(spaceRow).toBeVisible();
  const height = () => spaceRow.evaluate((element) => element.getBoundingClientRect().height);
  expect(await height()).toBe(28);
  expect(await window.evaluate(() => document.documentElement.dataset.density)).toBeUndefined();

  await window.goto(`${workbench}?view=appearance`);
  const compact = window.getByRole("radio", { name: "紧凑" });
  await compact.click();
  await expect(compact).toBeChecked();
  expect(await window.evaluate(() => document.documentElement.dataset.density)).toBe("compact");

  await window.getByRole("radio", { name: "浅色" }).click();
  expect(await window.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(
    false,
  );

  await window.goto(workbench);
  await expect(spaceRow).toBeVisible();
  expect(await height()).toBe(24);
  expect(await window.evaluate(() => document.documentElement.dataset.density)).toBe("compact");
  expect(await window.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(
    false,
  );
});
