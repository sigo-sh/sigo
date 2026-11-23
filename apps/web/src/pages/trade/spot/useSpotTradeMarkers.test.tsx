// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { useSpotTradeMarkers } from "./useSpotTradeMarkers";

afterEach(cleanup);
it("账户/市场未就绪可靠返回空标记", async () => {
  i18n.loadAndActivate({ locale: "en-US", messages: {} });
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      {/* 真 `useSpotUserFillsByTime` 跑在 fake spot runtime 上（未就绪时不订阅、不取数）。 */}
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
        ]}
      >
        <I18nProvider i18n={i18n}>
          {/* 未连接会话：真 useMasterAddress 回 undefined */}
          <TestAccountProvider account={null}>{children}</TestAccountProvider>
        </I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useSpotTradeMarkers(undefined), { wrapper });
  expect(await result.current.onRequestTradeMarkers(1, 2)).toEqual([]);
});
