// 发版构建的环境开关（ADR-0210 §7 / SIGLA-1769）：版本号与签名都由 CI 经 env 注入，electron-builder 配置只读这里。
// 本地 `pnpm -F desktop package` 不设任何变量 = 未签名、版本号沿用 package.json。
//
// - `SIGLA_DESKTOP_VERSION`：CI 按发版序号算出的 x.y.z，写进包内 package.json；electron-updater 按它比新旧。
//   🔴 不许带预发布后缀：electron-updater 见到 `-rc.1` 这类版本会改用 beta 渠道清单。
// - `SIGLA_DESKTOP_SIGN=1`：签名。macOS = Developer ID（`CSC_LINK` / `CSC_KEY_PASSWORD`）+ notarize
//   （App Store Connect API key，`APPLE_API_*`）；Windows = Azure Trusted Signing（Entra 服务主体 `AZURE_*`
//   + 账户参数 `AZURE_TRUSTED_SIGNING_*`）。只查本平台的凭据；缺一项即抛错——凭据缺失时 electron-builder
//   只会 warn 后照出未签名包，发出去就是 Gatekeeper / SmartScreen 拦截。

const MAC_SIGNING_ENV = [
  "CSC_LINK",
  "CSC_KEY_PASSWORD",
  "APPLE_API_KEY",
  "APPLE_API_KEY_ID",
  "APPLE_API_ISSUER",
];
const WIN_SIGNING_ENV = [
  "AZURE_TENANT_ID",
  "AZURE_CLIENT_ID",
  "AZURE_CLIENT_SECRET",
  "AZURE_TRUSTED_SIGNING_ENDPOINT",
  "AZURE_TRUSTED_SIGNING_ACCOUNT",
  "AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE",
  "AZURE_TRUSTED_SIGNING_PUBLISHER_NAME",
];

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} platform
 */
export function desktopReleaseConfig(env = process.env, platform = process.platform) {
  const version = env.SIGLA_DESKTOP_VERSION || undefined;
  if (version !== undefined && !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`SIGLA_DESKTOP_VERSION 必须是 x.y.z（不带预发布后缀），收到 ${version}`);
  }

  const sign = env.SIGLA_DESKTOP_SIGN === "1";
  if (sign) {
    const required = platform === "win32" ? WIN_SIGNING_ENV : MAC_SIGNING_ENV;
    const missing = required.filter((name) => !env[name]);
    if (missing.length > 0) {
      throw new Error(`SIGLA_DESKTOP_SIGN=1 但缺签名凭据：${missing.join(", ")}`);
    }
  }
  const signWindows = sign && platform === "win32";

  return {
    version,
    mac: {
      // undefined = 从 CSC_LINK 导入的钥匙串里自动发现 Developer ID Application；null = 不签名。
      identity: sign ? undefined : null,
      notarize: sign,
    },
    win: {
      azureSignOptions: signWindows
        ? {
            publisherName: env.AZURE_TRUSTED_SIGNING_PUBLISHER_NAME,
            endpoint: env.AZURE_TRUSTED_SIGNING_ENDPOINT,
            codeSigningAccountName: env.AZURE_TRUSTED_SIGNING_ACCOUNT,
            certificateProfileName: env.AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE,
          }
        : undefined,
    },
  };
}
