import {
  appRoute,
  DEEP_LINK_SCHEME,
  emitOpenUrl,
  expect,
  test,
  waitForChartReady,
} from "./fixtures";

/**
 * 场景：热启动深链——App 已开着，链接经 IPC 交渲染层就地导航；白名单外的链接被忽略（ADR-0210 §6）。
 * 系统投递（LaunchServices / 注册表）与真第二实例不在本层：main 收到的事件用 `app.emit` 直接打，归安装包 QA。
 * 前置：同 startup.spec.ts。
 * 动作：依次投 `open-url` settings（白名单外）→ `second-instance` argv portfolio → `open-url` trade/SOL。
 * 断言：落到 portfolio、再到 trade/SOL；全程同一文档（无 reload）；从未导航到 settings；teardown 判 CSP 零违规。
 * 安全/清理：真 HL testnet 只读；进程与 userData 由 fixture 回收。
 */
test("热启动深链：就地导航不 reload，白名单外的链接被忽略", async ({ launchDesktop }) => {
  const { app, mainWindow } = await launchDesktop();
  await expect(mainWindow.getByTestId("create-order-panel")).toBeVisible();
  // reload 会丢掉这个标记：用它证明是渲染层 router 就地导航。
  await mainWindow.evaluate(() => Object.assign(globalThis, { __siglaSameDocument: true }));
  const visited: string[] = [];
  mainWindow.on("framenavigated", (frame) => {
    if (frame === mainWindow.mainFrame()) visited.push(frame.url());
  });

  // 白名单外的链接先投；后一条正向信号到位时，前一条必已处理完（同一条 IPC 通道，按序投递）。
  await emitOpenUrl(app, `${DEEP_LINK_SCHEME}://settings`);
  await app.evaluate(({ app: electronApp }, url) => {
    electronApp.emit("second-instance", {}, [process.execPath, url], process.cwd());
  }, `${DEEP_LINK_SCHEME}://portfolio`);
  await expect(mainWindow).toHaveURL(appRoute("/portfolio"));

  await emitOpenUrl(app, `${DEEP_LINK_SCHEME}://trade/SOL`);
  await expect(mainWindow).toHaveURL(appRoute("/trade/SOL"));
  await waitForChartReady(mainWindow);

  expect(await mainWindow.evaluate(() => "__siglaSameDocument" in globalThis)).toBe(true);
  expect(visited.filter((url) => url.includes("/settings"))).toEqual([]);
});
