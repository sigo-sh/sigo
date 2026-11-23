// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { SymbolInfoCell } from "./cells";
import { outcomeRow, perpRow } from "./selectorRow.fixture";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{children}</TooltipProvider>
    </QueryClientProvider>
  );
}

afterEach(cleanup);

describe("SymbolInfoCell", () => {
  it("outcome 行渲染可操作星标并把点击交给统一 toggle", () => {
    const onToggleFavorite = vi.fn();
    render(
      <Providers>
        <SymbolInfoCell
          row={outcomeRow("Q")}
          showsKindBadge={false}
          onToggleFavorite={onToggleFavorite}
        />
      </Providers>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add to favorites" }));

    expect(onToggleFavorite).toHaveBeenCalledOnce();
  });

  it("outcome venue 原样渲染成徽章；缺失时不渲染空占位", () => {
    const { rerender } = render(
      <Providers>
        <SymbolInfoCell
          row={outcomeRow("Q", { venue: "mkr" })}
          showsKindBadge={false}
          onToggleFavorite={vi.fn()}
        />
      </Providers>,
    );
    expect(screen.getByTestId("symbol-badge-Q-slug").textContent).toBe("mkr");

    rerender(
      <Providers>
        <SymbolInfoCell row={outcomeRow("Q")} showsKindBadge={false} onToggleFavorite={vi.fn()} />
      </Providers>,
    );
    expect(screen.queryByTestId("symbol-badge-Q-slug")).toBeNull();
  });

  it("perp 行：杠杆徽章恒在；HIP-3 才有 dex 徽章；Pre-launch 醒目徽章", () => {
    render(
      <Providers>
        <SymbolInfoCell
          row={perpRow("xyz:OURA", { dex: "xyz" })}
          showsKindBadge
          onToggleFavorite={vi.fn()}
        />
        <SymbolInfoCell
          row={perpRow("NEW", { isPreLaunch: true })}
          showsKindBadge
          onToggleFavorite={vi.fn()}
        />
      </Providers>,
    );

    expect(screen.getByTestId("symbol-leverage-xyz:OURA").textContent).toBe("10x");
    expect(screen.getByTestId("symbol-dex-xyz:OURA").textContent).toBe("xyz");
    expect(screen.queryByTestId("symbol-dex-NEW")).toBeNull();
    expect(screen.getByTestId("symbol-prelaunch-NEW").textContent).toBe("Pre-launch");
    expect(screen.queryByTestId("symbol-prelaunch-xyz:OURA")).toBeNull();
    // perp 在混排视图里也不标类型（默认即 perp）。
    expect(screen.queryByTestId("symbol-kind-NEW")).toBeNull();
  });

  it("市场类型徽章只在混排视图出现", () => {
    const { rerender } = render(
      <Providers>
        <SymbolInfoCell row={outcomeRow("Q")} showsKindBadge onToggleFavorite={vi.fn()} />
      </Providers>,
    );
    expect(screen.getByTestId("symbol-kind-Q-slug").textContent).toBe("Outcome");

    rerender(
      <Providers>
        <SymbolInfoCell row={outcomeRow("Q")} showsKindBadge={false} onToggleFavorite={vi.fn()} />
      </Providers>,
    );
    expect(screen.queryByTestId("symbol-kind-Q-slug")).toBeNull();
  });
});
