import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

/**
 * SIGLA-67：市价单滑点可见 + 可改 + 真的进单。
 *
 * 单测覆盖不到的两截全在这条：① Max 就地弹窗写 zustand store、页脚订阅刷新，React Compiler
 * 只在真构建里跑（曾因裸调 store selector 被记忆化 → 订阅失效）；② 设置值 → assessOrderDraft
 * → 真 `/exchange` 载荷的整条装配。滑点固定值断言只针对**下单区市价单**——平仓/反手固定 8%，不受此设置影响。
 */

test("下单区市价单：footer 印 Est/Max，改设置后 FrontendMarket 保护价按新滑点算", async ({
  page,
}) => {
  await page.goto("/en-US/trade/BTC");

  const panel = page.getByTestId("create-order-panel");
  await expect(panel).toBeVisible();

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();

  // ⓪ 滑块下单（无用户限价）也要算得出 Est —— size 解析回退 mark 的闸：
  // 拿 draft.price("") 当参考价会把 size 解析成 0 → 整行恒印 `-- / --`（市价 tab 的常见用法）。
  // 单侧 `--` 是**另一回事**（该侧可见深度吃不满，故意不给偏小的乐观数），故只断言"不是两侧全空"。
  const ratioSlider = panel.getByRole("slider");
  await ratioSlider.click();
  await ratioSlider.press("End");
  await expect(page.getByTestId("est-slippage")).not.toHaveText("-- / --");

  await page.getByTestId("size-input").fill("0.001");

  // ① 市价 tab 才印滑点两行，Max 默认 8.00%（对齐官方）
  await expect(page.getByTestId("est-slippage")).toBeVisible();
  const maxSlippage = page.getByTestId("max-slippage");
  await expect(maxSlippage).toHaveText("8.00%");

  // ② 点 Max 就地弹 Adjust Max Slippage（SIGLA-1033），改成 1% 后 Confirm
  await maxSlippage.click();
  const dialog = page.getByTestId("max-slippage-dialog");
  const slippageInput = dialog.getByTestId("max-slippage-dialog-input");
  await expect(slippageInput).toHaveValue("8.00");
  await slippageInput.fill("1");
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(dialog).toBeHidden();
  await expect(maxSlippage).toHaveText("1.00%");

  // ③ 新滑点进单：市价买的保护价 = mid×(1+1%)
  const orderReqP = page.waitForRequest((req) => {
    if (!/\/exchange$/.test(req.url())) return false;
    try {
      return (req.postDataJSON() as { action?: { type?: string } })?.action?.type === "order";
    } catch {
      return false;
    }
  });

  const submitOrder = page.getByTestId("submit-order");
  await expect(submitOrder).toBeEnabled();
  await submitOrder.click();
  await page.getByTestId("confirm-submit").click();

  const body = (await orderReqP).postDataJSON() as {
    action: { orders: Array<{ p: string; t: { limit?: { tif?: string } } }> };
  };
  const order = body.action.orders[0]!;
  expect(order.t.limit?.tif, "市价单走 FrontendMarket").toBe("FrontendMarket");
  // activeAssetCtx 录制 mid=58639.5；×1.01=59225.895，买单向下规整到合法 tick。
  expect(order.p, "1% 滑点进入实际买单保护价").toBe("59225");
});
