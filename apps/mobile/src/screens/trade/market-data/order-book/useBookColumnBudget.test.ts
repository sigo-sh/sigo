import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it } from "vitest";

import { useBookColumnBudget } from "./useBookColumnBudget";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Budget = ReturnType<typeof useBookColumnBudget>;

function layoutEvent(height: number) {
  return { nativeEvent: { layout: { x: 0, y: 0, width: 152, height } } } as Parameters<
    Budget["onOrderFormLayout"]
  >[0];
}

/** 渲染 hook 并把每次 render 的返回值收进数组，最后一项即当前值。 */
async function renderBudget() {
  const renders: Budget[] = [];
  const Probe = () => {
    renders.push(useBookColumnBudget());
    return null;
  };
  const renderer = createRoot();
  await act(async () => renderer.render(createElement(Probe)));
  const current = (): Budget => renders[renders.length - 1];
  const report = async (
    handler: "onViewportLayout" | "onOrderFormLayout",
    height: number,
  ): Promise<void> => {
    await act(async () => current()[handler](layoutEvent(height)));
  };
  return { current, report, unmount: () => renderer.unmount() };
}

describe("useBookColumnBudget（盘口高度预算）", () => {
  it("两个来源任一未测出时为 undefined —— 盘口此时渲染骨架而不是按半个输入排版", async () => {
    const { current, report, unmount } = await renderBudget();

    expect(current().columnBudget).toBeUndefined();
    await report("onViewportLayout", 640);
    expect(current().columnBudget).toBeUndefined();
    await report("onOrderFormLayout", 551);
    expect(current().columnBudget).toBe(551);

    await act(async () => unmount());
  });

  it("下单卡每次变高变矮都跟随 —— 不是只认挂载后的第一次上报", async () => {
    // 这条钉死的是对 SIGLA-591「基线冻结」的推翻：卡片变矮到首帧高度以下时，盘口
    // 必须跟着收，否则它会挂在卡片外面下不来（实测短卡态溢出约 48pt）。
    const { current, report, unmount } = await renderBudget();

    await report("onViewportLayout", 640);
    await report("onOrderFormLayout", 551);
    expect(current().columnBudget).toBe(551);

    // 勾 TP/SL：卡片变高，盘口跟着长。
    await report("onOrderFormLayout", 620);
    expect(current().columnBudget).toBe(620);

    // 切到无 TP/SL 的短卡态：卡片变矮，盘口必须跟着收。
    await report("onOrderFormLayout", 503);
    expect(current().columnBudget).toBe(503);

    await act(async () => unmount());
  });

  it("取 min 兜住小屏：上区装不下下单卡时按上区可用高排，且扣掉两列容器的 pt-3", async () => {
    const { current, report, unmount } = await renderBudget();

    await report("onViewportLayout", 497 + 12);
    await report("onOrderFormLayout", 551);
    expect(current().columnBudget).toBe(497);

    await act(async () => unmount());
  });
});
