import { describe, expect, it } from "vitest";

import { parseKeychainCreationDate, safeStorageKeychainEntry } from "./keychainEntry";

// `security find-generic-password -s … -a …`（不带 -w）的真实输出形状：只读属性，不弹框。
const FOUND = `keychain: "/Users/x/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    0x00000007 <blob>="Sigla Testnet Safe Storage"
    "acct"<blob>="Sigla Testnet Key"
    "cdat"<timedate>=0x32303236313131303038303030305A00  "20261110080000Z\\000"
    "mdat"<timedate>=0x32303236313131303038303030305A00  "20261110080000Z\\000"
    "svce"<blob>="Sigla Testnet Safe Storage"
`;

describe("parseKeychainCreationDate", () => {
  it("取 cdat 的时间戳文本", () => {
    expect(parseKeychainCreationDate(FOUND)).toBe("20261110080000Z");
  });

  it("没有 cdat 行 ⇒ null（调用方按读不到处理）", () => {
    expect(parseKeychainCreationDate('keychain: "x"\nattributes:\n')).toBeNull();
  });
});

describe("safeStorageKeychainEntry", () => {
  it("与 Electron safeStorage 同名：<App> Safe Storage / <App> Key", () => {
    expect(safeStorageKeychainEntry("Sigla Testnet")).toEqual({
      service: "Sigla Testnet Safe Storage",
      account: "Sigla Testnet Key",
    });
  });
});
