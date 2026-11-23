import { type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { InfoTransportHealth, InfoTransportHealthSource } from "@sigla/shared-kernel";

import { InfoTransportHealthProvider } from "@/platform/shell/InfoTransportHealthProvider";

import { InfoRateLimitBanner } from "./InfoRateLimitBanner";

function createHealthSource() {
  let snapshot: InfoTransportHealth = { kind: "healthy" };
  const listeners = new Set<() => void>();
  const source: InfoTransportHealthSource = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    publish(next: InfoTransportHealth) {
      snapshot = next;
      for (const listener of listeners) listener();
    },
    source,
  };
}

function renderWithProviders(source: InfoTransportHealthSource, children: ReactNode) {
  return render(
    <I18nProvider i18n={i18n}>
      <InfoTransportHealthProvider source={source}>{children}</InfoTransportHealthProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("InfoRateLimitBanner", () => {
  it("429 时保留交易结构并提示自动重试，恢复后只移除提示", () => {
    const health = createHealthSource();
    renderWithProviders(
      health.source,
      <>
        <InfoRateLimitBanner />
        <div data-testid="trade-structure">Trade structure</div>
      </>,
    );
    const tradeStructure = screen.getByTestId("trade-structure");

    expect(screen.queryByRole("alert")).toBeNull();
    act(() => health.publish({ kind: "rate-limited", retryAt: Date.now() + 1_000 }));

    expect(screen.getByRole("alert").textContent).toContain(
      "Hyperliquid is rate limiting data requests. Retrying automatically…",
    );
    expect(screen.getByTestId("trade-structure")).toBe(tradeStructure);

    act(() => health.publish({ kind: "healthy" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("trade-structure")).toBe(tradeStructure);
  });
});
