import type { OAuthProviderAdapter } from "../../../application/connections/connectionAuthorization";
import {
  exchangeGoogleCode,
  GOOGLE_ISSUER,
  googleAuthorizeUrl,
  googleIssuerMatches,
  OAuthInvalidGrantError,
  refreshGoogleToken,
  revokeGoogleToken,
  type GoogleOAuthClientConfig,
} from "./googleOAuth";

/** Google 的授权服务器适配器（SIGLA-2391）：一份 OAuth app 配置 + 出网用的 fetch。 */
export function createGoogleOAuthProvider(
  config: GoogleOAuthClientConfig,
  fetcher: typeof fetch,
  now: () => number,
  options: { readonly includeGrantedScopes: boolean } = { includeGrantedScopes: true },
): OAuthProviderAdapter {
  return {
    providerName: "Google",
    issuer: GOOGLE_ISSUER,
    authorizeUrl: (input) => googleAuthorizeUrl(config, input, options),
    exchange: async (input) => {
      const { grant, identity } = await exchangeGoogleCode(config, fetcher, input, now());
      return {
        accessToken: grant.accessToken,
        refreshToken: grant.refreshToken,
        expiresAt: grant.expiresAt,
        scopes: grant.scopes,
        subject: identity.subject,
        account: identity.email,
      };
    },
    issuerMatches: googleIssuerMatches,
    revoke: (token) => revokeGoogleToken(config, fetcher, token),
    refresher: {
      refresh: (refreshToken) => refreshGoogleToken(config, fetcher, refreshToken, now()),
      isInvalidGrant: (error) => error instanceof OAuthInvalidGrantError,
    },
  };
}
