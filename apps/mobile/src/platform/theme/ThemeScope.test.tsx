import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { paletteTable } from "./palette";
import { ThemeScope } from "./ThemeScope";
import { applyThemePreference, useMobileThemeStore, useResolvedTheme } from "./themeState";
import { themeVarStyles } from "./themeVarStyles";
import { useThemeColors } from "./useThemeColors";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View" }));
vi.mock("@sigla/trade-settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/trade-settings")>();
  return {
    ...actual,
    useColorPreference: () => actual.COLOR_PREFERENCES[0],
    useUpTone: () => actual.UP_TONES[0],
  };
});

function Probe({ id }: { readonly id: string }) {
  const theme = useResolvedTheme();
  const colors = useThemeColors();
  return createElement("Probe", { id, theme, background: colors.background });
}

function probe(renderer: ReturnType<typeof createRoot>, id: string) {
  const [node] = renderer.container.queryAll((n) => n.type === "Probe" && n.props.id === id);
  return node?.props as { theme: string; background: string } | undefined;
}

describe("ThemeScope（SIGLA-1592 Gallery 页内 light / dark）", () => {
  it("子树切到局部档（className 变量 + imperative 色），子树外与全局偏好不动", async () => {
    applyThemePreference("light");
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <>
          <Probe id="outside" />
          <ThemeScope theme="dark">
            <Probe id="inside" />
          </ThemeScope>
        </>,
      ),
    );

    expect(probe(renderer, "outside")).toMatchObject({
      theme: "light",
      background: paletteTable.plain.base.light.classic.cool.background,
    });
    expect(probe(renderer, "inside")).toMatchObject({
      theme: "dark",
      background: paletteTable.plain.base.dark.classic.cool.background,
    });
    const [scopeView] = renderer.container.queryAll((n) => n.type === "View");
    expect(scopeView?.props.style).toBe(themeVarStyles.plain.base.dark.classic.cool);
    expect(useMobileThemeStore.getState()).toMatchObject({
      preference: "light",
      resolved: "light",
    });

    await act(async () => renderer.unmount());
  });
});
