import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { paletteTable, type ScreenSurface } from "../../../platform/theme/palette";
import type { ResolvedTheme } from "../../../platform/theme/themePreference";
import { applyThemePreference } from "../../../platform/theme/themeState";
import { themeVarStyles } from "../../../platform/theme/themeVarStyles";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Screen } from "./Screen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View", Platform: { OS: "ios", Version: "18.0" } }));
vi.mock("expo-router/react-navigation", async () => {
  const { createContext } = await vi.importActual<typeof import("react")>("react");
  return { HeaderHeightContext: createContext<number | undefined>(undefined) };
});
vi.mock("@sigla/trade-settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/trade-settings")>();
  return {
    ...actual,
    useColorPreference: () => actual.COLOR_PREFERENCES[0],
    useUpTone: () => actual.UP_TONES[0],
  };
});

function CardProbe() {
  return createElement("CardProbe", { card: useThemeColors().card });
}

async function renderScreen(surface: ScreenSurface, theme: ResolvedTheme = "light") {
  applyThemePreference(theme);
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <Screen surface={surface} className="px-4">
        <CardProbe />
      </Screen>,
    ),
  );
  const [root] = renderer.container.queryAll((n) => n.type === "View");
  const [probe] = renderer.container.queryAll((n) => n.type === "CardProbe");
  return { renderer, root, card: probe?.props.card as string };
}

describe("Screen", () => {
  it("plain：白底，子树的 card 取灰内容面板", async () => {
    const { renderer, root, card } = await renderScreen("plain");
    expect(root?.props.className).toBe("flex-1 bg-background px-4");
    expect(root?.props.style).toBe(themeVarStyles.plain.base.light.classic.cool);
    expect(card).toBe(paletteTable.plain.base.light.classic.cool.card);
    await act(async () => renderer.unmount());
  });

  it("grouped：灰底，子树的 card 取白卡", async () => {
    const { renderer, root, card } = await renderScreen("grouped");
    expect(root?.props.className).toBe("flex-1 bg-background px-4");
    expect(root?.props.style).toBe(themeVarStyles.grouped.base.light.classic.cool);
    expect(card).toBe(paletteTable.grouped.base.light.classic.cool.card);
    await act(async () => renderer.unmount());
  });

  it("chat：light 浅灰底 #f9f9fb，气泡 card 仍是 plain 的灰面板", async () => {
    const { renderer, root, card } = await renderScreen("chat");
    expect(root?.props.style).toBe(themeVarStyles.chat.base.light.classic.cool);
    expect(paletteTable.chat.base.light.classic.cool.background).toBe("#f9f9fb");
    expect(card).toBe("#f2f2f7");
    await act(async () => renderer.unmount());
  });

  it("chat：dark 与 plain 逐字一致", async () => {
    const { renderer, root, card } = await renderScreen("chat", "dark");
    expect(root?.props.style).toBe(themeVarStyles.chat.base.dark.classic.cool);
    expect(paletteTable.chat.base.dark.classic.cool).toEqual(
      paletteTable.plain.base.dark.classic.cool,
    );
    expect(card).toBe(paletteTable.plain.base.dark.classic.cool.card);
    await act(async () => renderer.unmount());
  });

  it("light 两种屏型的卡片面不同（grouped 白卡 / plain 灰面板）", () => {
    expect(paletteTable.grouped.base.light.classic.cool.card).not.toBe(
      paletteTable.plain.base.light.classic.cool.card,
    );
  });
});

// SIGLA-1698：iOS 26+ 原生头透明。`Screen` 默认整屏让开栏高；`underHeader` 屏内容从栏下滚过，
// 不让开，子树经 `useHeaderOverlap` 拿到栏高自己处理。旧系统头不透明，两者都不加顶距。
describe("Screen 与透明原生头", () => {
  async function loadOnIos26() {
    vi.resetModules();
    vi.doMock("react-native", () => ({ View: "View", Platform: { OS: "ios", Version: "26.0" } }));
    const { Screen: GlassScreen } = await import("./Screen");
    const { useHeaderOverlap } = await import("./headerOverlap");
    const { HeaderHeightContext } = await import("expo-router/react-navigation");
    vi.doUnmock("react-native");
    function OverlapProbe() {
      return createElement("OverlapProbe", { overlap: useHeaderOverlap() });
    }
    async function renderGlass(underHeader: boolean) {
      const renderer = createRoot();
      await act(async () =>
        renderer.render(
          <HeaderHeightContext.Provider value={116}>
            <GlassScreen surface="plain" underHeader={underHeader}>
              <OverlapProbe />
            </GlassScreen>
          </HeaderHeightContext.Provider>,
        ),
      );
      const [root] = renderer.container.queryAll((n) => n.type === "View");
      const [probe] = renderer.container.queryAll((n) => n.type === "OverlapProbe");
      return { style: root?.props.style as unknown, overlap: probe?.props.overlap as number };
    }
    return renderGlass;
  }

  it("默认整屏让开栏高，子树不再重复让开", async () => {
    const renderGlass = await loadOnIos26();
    const { style, overlap } = await renderGlass(false);

    expect(style).toContainEqual({ paddingTop: 116 });
    expect(overlap).toBe(0);
  });

  it("underHeader：不让开，子树拿到栏高", async () => {
    const renderGlass = await loadOnIos26();
    const { style, overlap } = await renderGlass(true);

    expect(Array.isArray(style)).toBe(false);
    expect(overlap).toBe(116);
  });

  it("旧系统（不透明头）不加顶距", async () => {
    const legacy = await renderScreen("plain");
    expect(legacy.root?.props.style).toBe(themeVarStyles.plain.base.light.classic.cool);
  });
});
