import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type {
  HyperliquidConnectionStatus,
  HyperliquidConnectionStatusSource,
} from "@sigla/shared-kernel";

import { ConnectionBanner } from "./ConnectionIndicator";
import { HyperliquidConnectionProvider } from "./HyperliquidConnectionProvider";

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

function createSource(initial: HyperliquidConnectionStatus) {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const source: HyperliquidConnectionStatusSource = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    source,
    publish(next: HyperliquidConnectionStatus) {
      snapshot = next;
      for (const listener of listeners) listener();
    },
  };
}

describe("全局连接指示", () => {
  it("online 无横条；断网 → offline 横条；恢复 → 横条消失", () => {
    const conn = createSource("online");
    render(
      <I18nProvider i18n={i18n}>
        <HyperliquidConnectionProvider source={conn.source}>
          <ConnectionBanner />
        </HyperliquidConnectionProvider>
      </I18nProvider>,
    );
    expect(screen.queryByTestId("connection-banner")).toBeNull();

    act(() => conn.publish("reconnecting"));
    expect(screen.getByTestId("connection-banner").dataset["connection"]).toBe("reconnecting");
    expect(screen.getByTestId("connection-banner").textContent).toContain(
      "Reconnecting to market data",
    );

    act(() => conn.publish("offline"));
    expect(screen.getByTestId("connection-banner").textContent).toContain("You are offline");

    act(() => conn.publish("online"));
    expect(screen.queryByTestId("connection-banner")).toBeNull();
  });

  it("没有 Provider 视为 online，不渲染横条", () => {
    render(
      <I18nProvider i18n={i18n}>
        <ConnectionBanner />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("connection-banner")).toBeNull();
  });
});
