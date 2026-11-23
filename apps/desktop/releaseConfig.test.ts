import { describe, expect, it } from "vitest";

import { desktopReleaseConfig } from "./releaseConfig.mjs";

const MAC_SECRETS = {
  CSC_LINK: "base64-p12",
  CSC_KEY_PASSWORD: "pw",
  APPLE_API_KEY: "/tmp/AuthKey.p8",
  APPLE_API_KEY_ID: "KEYID",
  APPLE_API_ISSUER: "issuer-uuid",
};
const WIN_SECRETS = {
  AZURE_TENANT_ID: "tenant",
  AZURE_CLIENT_ID: "client",
  AZURE_CLIENT_SECRET: "secret",
  AZURE_TRUSTED_SIGNING_ENDPOINT: "https://eus.codesigning.azure.net",
  AZURE_TRUSTED_SIGNING_ACCOUNT: "sigla",
  AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE: "sigla-public",
  AZURE_TRUSTED_SIGNING_PUBLISHER_NAME: "Sigla Labs",
};

describe("desktopReleaseConfig", () => {
  it("本地默认：不签名、不改版本号", () => {
    const config = desktopReleaseConfig({}, "darwin");
    expect(config.version).toBeUndefined();
    expect(config.mac.identity).toBeNull();
    expect(config.mac.notarize).toBe(false);
    expect(config.win.azureSignOptions).toBeUndefined();
  });

  it("CI 注入的版本号写进包（electron-updater 按它比新旧）", () => {
    expect(desktopReleaseConfig({ SIGLA_DESKTOP_VERSION: "1.0.57" }, "darwin").version).toBe(
      "1.0.57",
    );
  });

  it("版本号不是 x.y.z 拒绝：预发布后缀会让 electron-updater 改走 beta 渠道", () => {
    expect(() => desktopReleaseConfig({ SIGLA_DESKTOP_VERSION: "1.0.57-rc.1" }, "darwin")).toThrow(
      /SIGLA_DESKTOP_VERSION/,
    );
  });

  it("macOS 签名：自动发现 Developer ID 身份 + notarize", () => {
    const config = desktopReleaseConfig({ SIGLA_DESKTOP_SIGN: "1", ...MAC_SECRETS }, "darwin");
    expect(config.mac.identity).toBeUndefined();
    expect(config.mac.notarize).toBe(true);
  });

  it("要签名却缺凭据 → 响亮失败并列出缺的变量，绝不静默出未签名包", () => {
    expect(() =>
      desktopReleaseConfig({ SIGLA_DESKTOP_SIGN: "1", CSC_LINK: "x" }, "darwin"),
    ).toThrow(/CSC_KEY_PASSWORD.*APPLE_API_KEY.*APPLE_API_KEY_ID.*APPLE_API_ISSUER/s);
    expect(() => desktopReleaseConfig({ SIGLA_DESKTOP_SIGN: "1" }, "win32")).toThrow(
      /AZURE_TRUSTED_SIGNING_PUBLISHER_NAME/,
    );
  });

  it("Windows 签名：Azure Trusted Signing 参数原样交给 electron-builder", () => {
    const config = desktopReleaseConfig({ SIGLA_DESKTOP_SIGN: "1", ...WIN_SECRETS }, "win32");
    expect(config.win.azureSignOptions).toEqual({
      publisherName: "Sigla Labs",
      endpoint: "https://eus.codesigning.azure.net",
      codeSigningAccountName: "sigla",
      certificateProfileName: "sigla-public",
    });
  });

  it("只查本平台的凭据：mac runner 不要求 Azure 变量", () => {
    expect(() =>
      desktopReleaseConfig({ SIGLA_DESKTOP_SIGN: "1", ...MAC_SECRETS }, "darwin"),
    ).not.toThrow();
  });
});
