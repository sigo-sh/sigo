import type { Page } from "@playwright/test";

import { installAssetBrandingMock } from "../mocks/assetBrandingMock";
import { installHlMock, type HlMockHandle } from "../mocks/hlMock";
import { installNetworkGuard, type NetworkGuardHandle } from "../mocks/networkGuard";
import { installSpotMarketCapsMock } from "../mocks/spotMarketCapsMock";
import { installUserAuthOfflineMock } from "../mocks/userAuthOfflineMock";
import {
  buildActiveAssetCtxFrame,
  buildTradesFrame,
  type CanonicalMarketSnapshot,
} from "./paritySnapshot";

export interface SiglaAdapterHandle {
  readonly hlMock: HlMockHandle;
  readonly networkGuard: NetworkGuardHandle;
  assertClean(): void;
}

export async function installSiglaAdapter(
  page: Page,
  snapshot: CanonicalMarketSnapshot,
  appUrl: string,
): Promise<SiglaAdapterHandle> {
  const networkGuard = await installNetworkGuard(page, { appUrl });
  // 与默认确定性 fixture 同一组壳级 mock：DEV_AUTO_AUTH 的登录挑战走 users Worker、
  // 市场图标 manifest 走资产 CDN——不认领则启动卡在 boot fallback 且被 networkGuard 判出网。
  await installUserAuthOfflineMock(page);
  await installAssetBrandingMock(page);
  await installSpotMarketCapsMock(page);
  const hlMock = await installHlMock(page, {
    ws: {
      activeAssetCtx: buildActiveAssetCtxFrame(snapshot),
      allMids: {
        channel: "allMids",
        data: { mids: { BTC: snapshot.midPx ?? snapshot.markPx } },
      },
      // 刻意让 Last Trade ≠ Mark，防止 24h Change 错用成交价仍误绿。
      trades: buildTradesFrame(snapshot, snapshot.midPx ?? snapshot.markPx),
    },
  });

  await page.addInitScript(() => {
    localStorage.setItem("tour.kline_settings_guide", '"true"');
    localStorage.setItem("sigla.network", "testnet");
  });

  return {
    hlMock,
    networkGuard,
    assertClean() {
      hlMock.assertNoMissing();
      networkGuard.assertNoEscapes();
    },
  };
}
