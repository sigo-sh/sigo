import { describe, expect, it } from "vitest";

import type { ListCloudBackupsResult } from "@sigla/wallet";
import { restorableBackupCount } from "@sigla/wallet/testing";

import { selectSetupWalletCloudState } from "./setupWalletState";

const found = (count: number) =>
  ({
    ok: true,
    listing: {
      keyFile: true,
      entries: Array.from({ length: count }, (_, i) => ({ vaultId: `0x${i}`, kind: "seed" })),
    },
  }) as unknown as ListCloudBackupsResult;
const unavailable = (
  reason: "noAccount" | "authRequired" | "unsupported",
): ListCloudBackupsResult => ({
  ok: false,
  reason: "cloudUnavailable",
  unavailable: reason,
});
const select = (result: ListCloudBackupsResult | undefined, isError = false, isFetching = false) =>
  selectSetupWalletCloudState({
    result,
    isError,
    isFetching,
    // 生产经 `restorableBackupCountOf` 取同一计数口径
    restorableCount: result?.ok === true ? restorableBackupCount(result.listing) : undefined,
  });

describe("selectSetupWalletCloudState", () => {
  it("未到达 ⇒ loading", () => {
    expect(select(undefined)).toEqual({ kind: "loading" });
  });
  it("有备份 ⇒ found 带数量；空清单 ⇒ none", () => {
    expect(select(found(2))).toEqual({ kind: "found", count: 2 });
    expect(select(found(0))).toEqual({ kind: "none" });
  });
  it("条目数 = 本地钱包（秘密条目）；元数据条目不重复计；没有密钥文件 ⇒ 打不开，当 none", () => {
    const listing = (keyFile: boolean) =>
      ({
        ok: true,
        listing: {
          provider: "icloud",
          keyFile,
          entries: [
            { vaultId: "0x1", kind: "seed", sealedAt: 1 },
            { vaultId: "0x1", kind: "walletMetadata", sealedAt: 1 },
            { vaultId: "0x2", kind: "importedKey", sealedAt: 1 },
            { vaultId: "0x2", kind: "walletMetadata", sealedAt: 1 },
          ],
        },
      }) as unknown as ListCloudBackupsResult;
    expect(select(listing(true))).toEqual({ kind: "found", count: 2 });
    expect(select(listing(false))).toEqual({ kind: "none" });
  });
  it("读失败（未登录 iCloud / 授权）⇒ unreadable，不是 none", () => {
    expect(select(unavailable("noAccount"))).toEqual({
      kind: "unreadable",
      unavailable: "noAccount",
    });
    expect(select(unavailable("authRequired"))).toEqual({
      kind: "unreadable",
      unavailable: "authRequired",
    });
  });
  it("离线（cloudUnreachable）与抛错 ⇒ unreadable 无原因", () => {
    expect(select({ ok: false, reason: "cloudUnreachable" })).toEqual({
      kind: "unreadable",
      unavailable: undefined,
    });
    expect(select(undefined, true)).toEqual({ kind: "unreadable", unavailable: undefined });
  });
  it("设备不支持云备份 ⇒ unsupported", () => {
    expect(select(unavailable("unsupported"))).toEqual({ kind: "unsupported" });
  });
  it("重试中（失败后 refetch）⇒ loading，避免闪烁", () => {
    expect(select(unavailable("noAccount"), false, true)).toEqual({ kind: "loading" });
    expect(select(undefined, true, true)).toEqual({ kind: "loading" });
  });
});
