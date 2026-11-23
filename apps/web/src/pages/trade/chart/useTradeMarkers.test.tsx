// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { useTradeMarkers } from "./useTradeMarkers";

afterEach(cleanup);
it("账户/市场未就绪可靠返回空标记", async () => {
  i18n.loadAndActivate({ locale: "en-US", messages: {} });
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime())]}
      >
        <I18nProvider i18n={i18n}>
          {/* 未连接会话：真 useMasterAddress 回 undefined */}
          <TestAccountProvider account={null}>{children}</TestAccountProvider>
        </I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useTradeMarkers("ETH", undefined), { wrapper });
  expect(await result.current.onRequestTradeMarkers(1, 2)).toEqual([]);
});
