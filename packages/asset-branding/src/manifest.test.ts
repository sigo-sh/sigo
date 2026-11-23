import { describe, expect, it, vi } from "vitest";

import { perpAssetLogoIdentity, spotAssetLogoIdentity } from "./identity";
import {
  ASSET_LOGO_MANIFEST_URL,
  fetchAssetLogoManifest,
  parseAssetLogoManifest,
  resolveAssetLogoState,
  resolveAssetLogoUrl,
} from "./manifest";

const bitcoin = {
  schemaVersion: 1 as const,
  generatedAt: "2026-08-09T00:00:00.000Z",
  assets: {
    bitcoin: {
      path: "/market-icons/v1/assets/bitcoin-012345abcdef.png",
      sha256: "0".repeat(64),
    },
  },
  identities: {
    "mainnet:perp:BTC": "bitcoin",
    "mainnet:spot:0xbtc": "bitcoin",
  },
};

describe("asset logo manifest", () => {
  it("用稳定协议身份解析同一底层资产", () => {
    const manifest = parseAssetLogoManifest(bitcoin);
    expect(resolveAssetLogoUrl(manifest, perpAssetLogoIdentity("mainnet", "BTC"))).toBe(
      "https://assets.sigla.pro/market-icons/v1/assets/bitcoin-012345abcdef.png",
    );
    expect(resolveAssetLogoUrl(manifest, spotAssetLogoIdentity("mainnet", "0xbtc"))).toContain(
      "bitcoin-012345abcdef.png",
    );
  });

  it("未知身份不做 symbol 猜测", () => {
    const manifest = parseAssetLogoManifest(bitcoin);
    expect(resolveAssetLogoUrl(manifest, perpAssetLogoIdentity("mainnet", "DOGE"))).toBeNull();
  });

  it("区分加载、可用、缺失与失败状态", () => {
    const identity = perpAssetLogoIdentity("mainnet", "BTC");
    const missingIdentity = perpAssetLogoIdentity("mainnet", "DOGE");
    const manifest = parseAssetLogoManifest(bitcoin);

    expect(resolveAssetLogoState(undefined, identity, false)).toEqual({ status: "loading" });
    expect(resolveAssetLogoState(manifest, identity, false)).toEqual({
      status: "ready",
      url: "https://assets.sigla.pro/market-icons/v1/assets/bitcoin-012345abcdef.png",
    });
    expect(resolveAssetLogoState(manifest, missingIdentity, false)).toEqual({ status: "missing" });
    expect(resolveAssetLogoState(undefined, identity, true)).toEqual({ status: "error" });
    expect(resolveAssetLogoState(undefined, undefined, false)).toEqual({ status: "missing" });
  });

  it("拒绝外部图片地址和悬空映射", () => {
    expect(() =>
      parseAssetLogoManifest({
        ...bitcoin,
        assets: { bitcoin: { ...bitcoin.assets.bitcoin, path: "https://evil.example/btc.png" } },
      }),
    ).toThrow("Invalid asset logo entry");
    expect(() =>
      parseAssetLogoManifest({ ...bitcoin, identities: { "mainnet:perp:BTC": "missing" } }),
    ).toThrow("Invalid asset logo identity");
  });

  it("只从固定 manifest URL 拉取并校验响应", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(bitcoin), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(fetchAssetLogoManifest(fetcher)).resolves.toEqual(bitcoin);
    expect(fetcher).toHaveBeenCalledWith(ASSET_LOGO_MANIFEST_URL);
  });
});
