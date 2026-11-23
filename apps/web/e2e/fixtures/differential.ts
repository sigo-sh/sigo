import { test as base, expect, type Page } from "@playwright/test";

import {
  installHyperliquidAdapter,
  OFFICIAL_TESTNET_TRADE_URL,
  type HyperliquidAdapterHandle,
} from "../differential/hyperliquidAdapter";
import {
  loadCanonicalMarketSnapshot,
  type CanonicalMarketSnapshot,
} from "../differential/paritySnapshot";
import { installSiglaAdapter, type SiglaAdapterHandle } from "../differential/siglaAdapter";
import { recordedKlineClockMs } from "../mocks/recordings";

interface DifferentialFixtures {
  readonly canonicalSnapshot: CanonicalMarketSnapshot;
  readonly siglaAdapter: SiglaAdapterHandle;
  readonly referencePage: Page;
  readonly referenceAdapter: HyperliquidAdapterHandle;
  readonly officialTradeUrl: string;
}

const siglaAdapters = new WeakMap<Page, SiglaAdapterHandle>();
const referenceAdapters = new WeakMap<Page, HyperliquidAdapterHandle>();

export const test = base.extend<DifferentialFixtures>({
  canonicalSnapshot: [
    async ({ browserName: _browserName }, provide) => {
      await provide(loadCanonicalMarketSnapshot());
    },
    { scope: "test" },
  ],

  page: async ({ page, baseURL, canonicalSnapshot }, provide) => {
    if (!baseURL) throw new Error("差分 E2E 缺少 baseURL，无法建立密闭网");
    const handle = await installSiglaAdapter(page, canonicalSnapshot, baseURL);
    siglaAdapters.set(page, handle);
    await page.clock.install({ time: recordedKlineClockMs() });
    try {
      await provide(page);
    } finally {
      handle.assertClean();
    }
  },

  siglaAdapter: async ({ page }, provide) => {
    const adapter = siglaAdapters.get(page);
    if (!adapter) throw new Error("差分 E2E 未安装 Sigla adapter");
    await provide(adapter);
  },

  referencePage: async ({ browser, canonicalSnapshot }, provide) => {
    const context = await browser.newContext({
      locale: "en-US",
      timezoneId: "UTC",
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const handle = await installHyperliquidAdapter(page, canonicalSnapshot);
    referenceAdapters.set(page, handle);
    await page.clock.install({ time: recordedKlineClockMs() });
    try {
      await provide(page);
    } finally {
      try {
        handle.assertClean();
      } finally {
        await context.close();
      }
    }
  },

  referenceAdapter: async ({ referencePage }, provide) => {
    const adapter = referenceAdapters.get(referencePage);
    if (!adapter) throw new Error("差分 E2E 未安装 Hyperliquid adapter");
    await provide(adapter);
  },

  officialTradeUrl: OFFICIAL_TESTNET_TRADE_URL,
});

export { expect };
