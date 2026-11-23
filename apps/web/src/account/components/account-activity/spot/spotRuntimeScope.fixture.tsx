/**
 * 余额表测试的 spot runtime 作用域：本账户视角的 `BalancesView` 套着新鲜度外框（ADR-0324），外框读 spot 余额 feed，
 * 必须有 spot runtime 在场。这里绑 `/testing` 门的 fake runtime（ADR-0323 §5：只摆输入、不 mock 包根），
 * 并覆盖 `render` 让调用点零改动（`rerender` 同样留在作用域内）。余额本身仍由测试经 `spotData` 喂入，外框只读 feed 的 `freshness`。
 */
import type { ReactElement, ReactNode } from "react";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { render as renderWithI18n } from "@/platform/i18n/renderWithI18n.fixture";

export function render(ui: ReactElement) {
  const spot = createTestSpotRuntime();
  return renderWithI18n(ui, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <RuntimeRegistryProvider create={() => [bindRuntime(spotRuntimeSlot, spot)]}>
        {children}
      </RuntimeRegistryProvider>
    ),
  });
}
