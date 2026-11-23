// 说明窗现读 readiness（SIGLA-1484）：sheet 由写意图门命令式打开，连签失败发生在打开之后——未入金被 HL 拒
// 必须在窗内变成「先入金」文案，而不是停在打开那一刻的快照、静默复位。
import { act, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradingReadiness } from "../../../platform/auth/useTradingReadiness";
import { EnableTradingSheet } from "./EnableTradingSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// readiness 替身照生产同形「可订阅」：真身经 AccountContext 推送新值，组件因订阅而重渲；
// 不能靠测试重渲根节点把新值带下去（React Compiler 下子元素会被缓存，重渲根节点到不了它）。
const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    readiness: null as TradingReadiness | null,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    publish: () => {
      for (const listener of listeners) listener();
    },
  };
});

vi.mock("react-native", () => ({ Text: "Text", View: "View", ActivityIndicator: "Spinner" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0", primaryForeground: "#000", mutedForeground: "#999" }),
}));
vi.mock("../../../platform/auth/useTradingReadiness", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useTradingReadiness: () => useSyncExternalStore(mocks.subscribe, () => mocks.readiness),
  };
});
vi.mock("../../../platform/errors/PresentationErrorText", async () => {
  const { createElement } = await import("react");
  return {
    PresentationErrorText: ({ summary }: { summary: string }) =>
      createElement("Text", null, summary),
  };
});
vi.mock("../../../ui", async () => {
  const { createElement } = await import("react");
  return {
    Icon: "Ionicons",
    ...(await vi.importActual("../../../ui/patterns/callout/Callout")),
    ...(await vi.importActual("../../../ui/primitives/icon-hero/IconHero")),
    Button: ({ children, ...props }: { children: ReactNode }) =>
      createElement("Pressable", props, createElement("Text", null, children)),
    SheetHeader: ({ title }: { title: string }) => createElement("Text", null, title),
  };
});

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

function readiness(overrides: Partial<TradingReadiness> = {}): TradingReadiness {
  return {
    status: "NeedsEnableTrading",
    enableTrading: () => Promise.resolve(false),
    isEnabling: false,
    steps: ["agent", "builderFee"],
    activeStep: null,
    enableError: null,
    ...overrides,
  };
}

const views: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const view of views.splice(0)) await act(async () => view.unmount());
});

function texts(container: TestInstance): string[] {
  return container
    .queryAll((node) => node.type === "Text")
    .flatMap((node) => node.children.filter((child): child is string => typeof child === "string"));
}

describe("EnableTradingSheet", () => {
  it("打开后才发生的连签失败（未入金）在窗内显示「先入金」，按钮变「再试一次」", async () => {
    mocks.readiness = readiness();
    const view = createRoot({ textComponentTypes: ["Text"] });
    views.push(view);
    const render = () =>
      view.render(
        <I18nProvider i18n={i18n}>
          <EnableTradingSheet onExit={vi.fn()} onClose={vi.fn()} />
        </I18nProvider>,
      );
    await act(async () => render());
    expect(texts(view.container)).not.toContain("Couldn’t enable trading");

    await act(async () => {
      mocks.readiness = readiness({
        enableError: new Error(
          "Must deposit before performing actions. User: 0x667096f621c989779693cde5029bebb0c0ee7ba4",
        ),
      });
      mocks.publish();
    });

    const shown = texts(view.container);
    expect(shown).toContain("Couldn’t enable trading");
    expect(shown).toContain(
      "Your Hyperliquid account is not active. Deposit funds first, then enable trading.",
    );
    expect(shown).toContain("Try enabling again");
  });

  it("连签走到 Ready ⇒ 经 onExit 以 completed 交还门宿主（关闭与结算归宿主，ADR-0233）", async () => {
    mocks.readiness = readiness();
    const onExit = vi.fn();
    const view = createRoot({ textComponentTypes: ["Text"] });
    views.push(view);
    await act(async () =>
      view.render(
        <I18nProvider i18n={i18n}>
          <EnableTradingSheet onExit={onExit} onClose={vi.fn()} />
        </I18nProvider>,
      ),
    );
    expect(onExit).not.toHaveBeenCalled();
    await act(async () => {
      mocks.readiness = readiness({ status: "Ready" });
      mocks.publish();
    });
    expect(onExit).toHaveBeenCalledWith({ kind: "completed" });
  });
});
