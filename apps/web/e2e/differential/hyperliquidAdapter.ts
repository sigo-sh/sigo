import type { Page } from "@playwright/test";

import {
  installReferenceFixture,
  type ReferenceFixtureHandle,
} from "../mocks/referenceFixtureRegistry";
import {
  installReferenceNetworkGuard,
  type ReferenceNetworkGuardHandle,
} from "../mocks/referenceNetworkGuard";
import type { CanonicalMarketSnapshot } from "./paritySnapshot";

export const OFFICIAL_TESTNET_TRADE_URL = "https://app.hyperliquid-testnet.xyz/trade/BTC";

export interface HyperliquidAdapterHandle {
  readonly fixture: ReferenceFixtureHandle;
  readonly networkGuard: ReferenceNetworkGuardHandle;
  assertClean(): void;
}

export async function installHyperliquidAdapter(
  page: Page,
  snapshot: CanonicalMarketSnapshot,
): Promise<HyperliquidAdapterHandle> {
  const networkGuard = await installReferenceNetworkGuard(page);
  const fixture = await installReferenceFixture(page, snapshot);
  return {
    fixture,
    networkGuard,
    assertClean() {
      fixture.assertNoMissing();
      networkGuard.assertNoEscapes();
    },
  };
}
