import { expect, test } from "./fixtures";

/**
 * 场景：CSP 真是 enforce 的，且违规探针不空转——其余用例「零违规」断言的前提。
 * 前置：同 startup.spec.ts。
 * 动作：渲染层 `fetch` 一个 connect-src 白名单外的 origin。
 * 断言：请求被拦（reject）；探针收到这条违规（取走后 teardown 仍判其余零违规）。
 * 安全/清理：请求在 CSP 层就被拦，不出网；进程与 userData 由 fixture 回收。
 */
test("CSP 是 enforce 的，且探针抓得到违规", async ({ launchDesktop }) => {
  const { mainWindow, takeCspViolations } = await launchDesktop();
  await expect(mainWindow.getByTestId("create-order-panel")).toBeVisible();

  await expect(mainWindow.evaluate(() => fetch("https://example.com/csp-probe"))).rejects.toThrow();
  await expect.poll(() => takeCspViolations("example.com")).not.toEqual([]);
});
