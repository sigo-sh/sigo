import { describe, expect, it } from "vitest";

import { PACKAGED_FUSES, packagedHardeningViolations } from "./packagedHardening.mjs";

// @electron/fuses 读出的线：按 FuseV1Options 下标，值为 FuseState（48 = 关、49 = 开）。
const OFF = 48;
const ON = 49;
const HARDENED_WIRE = {
  version: "1",
  0: OFF, // RunAsNode
  1: ON, // EnableCookieEncryption
  2: OFF, // EnableNodeOptionsEnvironmentVariable
  3: OFF, // EnableNodeCliInspectArguments
  4: ON, // EnableEmbeddedAsarIntegrityValidation
  5: ON, // OnlyLoadAppFromAsar
  6: OFF, // LoadBrowserProcessSpecificV8Snapshot（不在加固表里，不断言）
  7: OFF, // GrantFileProtocolExtraPrivileges
};
const GOOD = {
  fuseWire: HARDENED_WIRE,
  resourceEntries: ["app.asar", "app-update.yml", "icon.icns"],
  asarFiles: [
    "/package.json",
    "/out/main/index.js",
    "/renderer/index.html",
    "/renderer/content-security-policy.txt",
  ],
};

describe("PACKAGED_FUSES", () => {
  it("与 ADR-0265 §3 表一致：三关一关、三开", () => {
    expect(PACKAGED_FUSES).toEqual({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      grantFileProtocolExtraPrivileges: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      enableCookieEncryption: true,
    });
  });
});

describe("packagedHardeningViolations", () => {
  it("加固到位的产物：无违规", () => {
    expect(packagedHardeningViolations(GOOD)).toEqual([]);
  });

  it("逐条报出没翻对的 fuse（默认出厂值 = 全没翻）", () => {
    const factory = { version: "1", 0: ON, 1: OFF, 2: ON, 3: ON, 4: OFF, 5: OFF, 6: OFF, 7: ON };
    expect(packagedHardeningViolations({ ...GOOD, fuseWire: factory })).toEqual([
      "fuse runAsNode: expected off, got on",
      "fuse enableNodeOptionsEnvironmentVariable: expected off, got on",
      "fuse enableNodeCliInspectArguments: expected off, got on",
      "fuse grantFileProtocolExtraPrivileges: expected off, got on",
      "fuse enableEmbeddedAsarIntegrityValidation: expected on, got off",
      "fuse onlyLoadAppFromAsar: expected on, got off",
      "fuse enableCookieEncryption: expected on, got off",
    ]);
  });

  it("fuse 被移除 / 读不到也算违规", () => {
    const { 5: _removed, ...rest } = HARDENED_WIRE;
    expect(packagedHardeningViolations({ ...GOOD, fuseWire: { ...rest, 0: 114 } })).toEqual([
      "fuse runAsNode: expected off, got 114",
      "fuse onlyLoadAppFromAsar: expected on, got missing",
    ]);
  });

  it("包内有独立 renderer 资源目录、或 asar 里缺渲染层入口 / CSP：违规", () => {
    expect(
      packagedHardeningViolations({
        ...GOOD,
        resourceEntries: [...GOOD.resourceEntries, "renderer"],
        asarFiles: ["/package.json", "/out/main/index.js"],
      }),
    ).toEqual([
      "Resources/renderer exists: renderer must live inside app.asar",
      "app.asar is missing /renderer/index.html",
      "app.asar is missing /renderer/content-security-policy.txt",
    ]);
  });
});
