import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * 分享卡（ADR-0099）浏览器旅程：持仓行 PNL 单元格分享入口 → 弹窗 → 卡面出冻结数值。
 *
 * 卡面快照的坍缩规则低层已覆盖（`positionShareSnapshot.test.ts`）；此处抓**只在浏览器现形**的两层：
 * 1. 「入口 → 弹窗 → 卡面渲染出这一行的数值」的整链装配（表格行 + 快照构造 + 弹窗）；
 * 2. **卡面恒定深色**——它不吃主题，light 主题下仍必须是深底。这是唯一能证它的层：
 *    unit/integration 拿不到计算样式（ADR-0099「代价一」）。
 *
 * ⚠️ 导航去 **BTC** 而不是持仓所在的 ETH：持仓表默认列全部持仓（Market 筛选缺省 All），分享入口
 * 与当前市场无关；而 ETH 页会把持仓线画进 TradingView，本地 dev 下 vendor 在那条路径上抛
 * "Value is null" 崩掉整页（**develop 既有问题、与本票无关**——同一现象让 `close-position-flow.spec`
 * 在本机同样红；已收窄并单开 **SIGLA-82**）。换个 coin 就绕开那条与本票无关的路径。
 */
const account = scenarios.accountWithPositions();

test.use({
  hlMock: {
    info: { clearinghouseState: account.info },
    ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
  },
});

test("分享入口：点 PNL 单元格图标 → 弹窗打开 → 卡面渲染该行的冻结数值", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");

  await page.getByTestId("tab-positions").click();
  await expect(page.getByTestId("positions-view")).toBeVisible();

  // 入口必须是可聚焦、可键盘触发的真按钮（改造前是裸 icon）
  const share = page.getByTestId("pos-share").first();
  await expect(share).toBeVisible();
  await expect(share).toHaveAttribute("aria-label", /share/i);
  const rowEntryPrice = (await page.getByTestId("pos-entry").first().innerText()).trim();

  await share.focus();
  await page.keyboard.press("Enter");

  await expect(page.getByTestId("position-share-dialog")).toBeVisible();
  const card = page.getByTestId("position-share-card");
  await expect(card).toBeVisible();

  // 卡面数值来自该行的快照：入场价与持仓行一致，ROE 为带符号百分比（官方 ShareModal 1dp，SIGLA-1227）
  await expect(card).toContainText(rowEntryPrice);
  await expect(page.getByTestId("position-share-roe")).toHaveText(/^[+-]\d+(,\d{3})*\.\d%$/);
  await expect(page.getByTestId("position-share-direction")).toHaveText(/^(LONG|SHORT) \d+X$/);

  // 隐私口径（ADR-0099 决策 4）：卡面不印 size / $PnL / 名义价值 / 保证金 / 权益
  await expect(card).not.toContainText("$");
  await expect(card).not.toContainText(/size/i);
});

test("Save Image：真的触发下载，文件名带币种/方向/杠杆，DOM→PNG 不静默失败", async ({ page }) => {
  // DOM→PNG 这一段**只有这里**有网：`html-to-image` 在 jsdom 跑不起来（ADR-0099「代价二」）。
  await page.goto("/en-US/trade/BTC");
  await page.getByTestId("tab-positions").click();
  await page.getByTestId("pos-share").first().click();
  await expect(page.getByTestId("position-share-card")).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("position-share-save").click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toMatch(/^sigla-[a-z0-9-]+-(long|short)-\d+x\.png$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const png = Buffer.concat(chunks);
  // PNG magic number + 非空：出图静默失败（空文件 / dataURL 落成空串）在这里现形
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(png.byteLength).toBeGreaterThan(5_000);
});

test("分发：Copy Link 复制含 locale 段的深链，编辑文案后 Share on X 带上它", async ({ page }) => {
  // URL / 文案构造已在 `positionShareTargets.test.ts` 单测；这里只证壳把它们接对了
  // （locale 段来自实际路由、文案来自实际输入框、剪贴板真写进去）。
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/en-US/trade/BTC");
  await page.getByTestId("tab-positions").click();
  await page.getByTestId("pos-share").first().click();
  await expect(page.getByTestId("position-share-card")).toBeVisible();

  await page.getByTestId("position-share-copy-link").click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/\/en-US\/trade\/[A-Za-z0-9@]+$/);

  // 文案可编辑，且带进 X intent；图片需手动附加的提示常驻
  await page.getByTestId("position-share-text").fill("my best trade #btc");
  const intentHref = await page.getByTestId("position-share-x").getAttribute("href");
  const intent = new URL(intentHref ?? "");
  expect(intent.origin + intent.pathname).toBe("https://x.com/intent/tweet");
  expect(intent.searchParams.get("text")).toBe("my best trade #btc");
  expect(intent.searchParams.get("url")).toBe(copied);
  await expect(page.getByTestId("position-share-attach-note")).toBeVisible();
});

test("卡面恒定深色：light 主题下仍是深底（不吃主题，ADR-0099 决策 1）", async ({ page }) => {
  // zustand persist 信封 {state, version}——与 app 同一个 key（landing.spec 已钉死该口径）
  await page.addInitScript(() => {
    localStorage.setItem("sigla-theme", JSON.stringify({ state: { theme: "light" }, version: 0 }));
  });

  await page.goto("/en-US/trade/BTC");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.getByTestId("tab-positions").click();
  await page.getByTestId("pos-share").first().click();

  const card = page.getByTestId("position-share-card");
  await expect(card).toBeVisible();

  const bg = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
  // 🔴 必须先排除**透明**：`rgba(0,0,0,0)` 的亮度也是 0，只测亮度会让「卡底根本没上色」恒绿。
  expect(bg, "卡底必须是不透明色（透明会让亮度断言假绿）").toMatch(/^rgb\(\d+,\s*\d+,\s*\d+\)$/);
  const [r, g, b] = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(bg)?.slice(1).map(Number) ?? [];
  // 感知亮度（Rec. 601）——深底远低于 60；light 主题若渗进来这里会是接近 255 的白卡
  const luminance = 0.299 * (r ?? 255) + 0.587 * (g ?? 255) + 0.114 * (b ?? 255);
  expect(luminance, `卡底应为深色，实测 ${bg}`).toBeLessThan(60);
});
