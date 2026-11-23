// bot 头像 `BotAvatar`：按档定尺寸、按 avatar 取形状 / 颜色（全部形状跟随色板）、纯装饰（读屏跳过）。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { BotAvatar as BotAvatarValue } from "@sigla/bot";

import { BotAvatar } from "./BotAvatar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("../../ui", async () => ({
  // 只取固定色表：整个 ui 入口会拉起 reanimated 等原生模块
  fixedColors: (
    await vi.importActual<typeof import("../../ui/foundation/fixedColors")>(
      "../../ui/foundation/fixedColors",
    )
  ).fixedColors,
}));
vi.mock("react-native-svg", () => ({ default: "Svg", G: "G", Path: "Path", Rect: "Rect" }));

async function render(avatar: BotAvatarValue, size: 26 | 52 = 52) {
  const renderer = createRoot();
  await act(async () => renderer.render(<BotAvatar avatar={avatar} size={size} testID="avatar" />));
  const all = renderer.container.queryAll(() => true);
  const of = (type: string) => all.filter((node: TestInstance) => node.type === type);
  return { renderer, svg: of("Svg")[0], path: of("Path")[0], groups: of("G"), eyes: of("Rect") };
}

describe("BotAvatar", () => {
  it("边长 = 档位、viewBox 100，读屏跳过", async () => {
    const { renderer, svg } = await render({ shape: "coin", color: "blue" }, 26);
    expect(svg?.props).toMatchObject({
      testID: "avatar",
      width: 26,
      height: 26,
      viewBox: "0 0 100 100",
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
    });
    await act(async () => renderer.unmount());
  });

  it("体与眼的 transform 同稿：translate(tx ty) scale(s) / translate(ex-50, ey-46.5)", async () => {
    const { renderer, groups, path } = await render({ shape: "pie", color: "violet" });
    expect(groups.map((g) => g.props.transform)).toEqual([
      "translate(4.47 2.62) scale(0.929)",
      `translate(${41.6 - 50} ${60.2 - 46.5})`,
    ]);
    expect(path?.props).toMatchObject({ fill: "#8b5cf6", stroke: "#8b5cf6", strokeWidth: 4 });
    await act(async () => renderer.unmount());
  });

  it("浅填充换深色眼；金条等形状同样跟随所选颜色", async () => {
    const amber = await render({ shape: "bell", color: "amber" });
    expect(amber.eyes.map((r) => r.props.fill)).toEqual(["#1f1a14", "#1f1a14"]);
    await act(async () => amber.renderer.unmount());

    const gold = await render({ shape: "goldbar", color: "green" });
    expect(gold.path?.props.fill).toBe("#22c55e");
    expect(gold.eyes.map((r) => r.props.fill)).toEqual(["#1f1a14", "#1f1a14"]);
    await act(async () => gold.renderer.unmount());

    const blue = await render({ shape: "bull", color: "blue" });
    expect(blue.path?.props.fill).toBe("#3b82f6");
    expect(blue.eyes.map((r) => r.props.fill)).toEqual(["#ffffff", "#ffffff"]);
    await act(async () => blue.renderer.unmount());
  });
});
