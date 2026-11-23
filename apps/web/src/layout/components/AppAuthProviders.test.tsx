// @vitest-environment jsdom
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { queryClient } from "@/boot/queryClient";

import { AppAuthProviders } from "./AppAuthProviders";

vi.mock("@/platform/auth", () => ({
  WebAuthSessionProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/platform/auth/web-auth-session/DevWebAuthSessionProvider", () => ({
  DevWebAuthSessionProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/platform/wallet/devWalletSources", () => ({ devAutoAuthEnabled: false }));

function QueryClientProbe() {
  const client = useQueryClient();
  return <span data-testid="probe">{client === queryClient ? "shared" : "other"}</span>;
}

describe("AppAuthProviders", () => {
  // 回归（SIGLA-1706）：QueryClientProvider 曾随 Privy provider 一起挂，删 Privy 时丢失 ⇒ 整站「No QueryClient set」。
  it("子树拿得到全站共用的 QueryClient", () => {
    render(
      <AppAuthProviders>
        <QueryClientProbe />
      </AppAuthProviders>,
    );
    expect(screen.getByTestId("probe").textContent).toBe("shared");
  });
});
