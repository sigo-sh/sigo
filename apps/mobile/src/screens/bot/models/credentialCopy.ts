// 模型凭证的界面文案（口径同 Web `credentialCopy`）：错误写明原因和下一步，点名服务商；provider 错误体永不上屏（服务端已脱敏到错误码）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { CredentialStatus, ModelProvider, ProviderRegion } from "@sigla/agent-tooling";
import type { BotCredentialFailure } from "@sigla/model-access";
import { statusSinceText } from "@sigla/model-access/copy";
import { providerDisplayName, providerKeyHost } from "@sigla/model-access/shell";

/** 写失败 → 显示在字段或按钮下的一句话。 */
export function useCredentialFailureMessage(): (
  failure: BotCredentialFailure,
  provider: ModelProvider,
  /** 自定义端点的名称；预设服务商不传。 */
  endpointName?: string | null,
) => string {
  const { t, i18n } = useLingui();
  return (failure, provider, endpointName = null) => {
    const name = providerDisplayName(provider, endpointName);
    const keyHost = provider === "custom" ? name : providerKeyHost(provider);
    if (provider === "custom" && failure === "invalid_key") {
      return t`This endpoint rejected the key. Check it and try again.`;
    }
    switch (failure) {
      case "invalid_key":
        return i18n._(
          msg({
            message: `${ph({ name })} rejected this key. Check that you copied all of it, or create a new one.`,
          }),
        );
      case "out_of_credit":
        return i18n._(
          msg({
            message: `This key works, but the account is out of credit. Top up with ${ph({ name })}, then try again.`,
          }),
        );
      case "rate_limited":
        return i18n._(
          msg({
            message: `${ph({ name })} is rate limiting this key. Wait a moment and try again.`,
          }),
        );
      case "plan_limit_reached":
        return i18n._(
          msg({
            message: `Your ${ph({ name })} plan has reached its usage limit. Wait for it to reset, then try again.`,
          }),
        );
      case "model_unavailable":
        return i18n._(
          msg({
            message: `This key can’t use the model it needs. Check the key’s permissions with ${ph({ name })}.`,
          }),
        );
      case "coding_plan_key":
        return i18n._(
          msg({
            message: `This is a coding plan key. Bots need a pay-as-you-go key, so create one on ${ph({ keyHost })}.`,
          }),
        );
      case "ip_restricted":
        return i18n._(
          msg({
            message: `${ph({ name })} blocked the request because your organization has an IP allowlist. Sigla’s addresses change, so turn the allowlist off and try again.`,
          }),
        );
      case "tool_unsupported":
        return t`A model didn’t call a tool in the test. Bots need tool calling, so pick another model.`;
      case "endpoint_url_invalid":
        return t`Use an https:// address. IP addresses and private networks aren’t allowed.`;
      case "endpoint_blocked":
        return t`Couldn’t resolve this address, or it isn’t allowed. Check it and try again.`;
      case "endpoint_redirected":
        return t`This address redirects. Enter the final address.`;
      case "custom_endpoints_disabled":
        return t`Custom endpoints aren’t available yet.`;
      case "model_not_allowed":
        return t`This model isn’t supported anymore. Pick another model.`;
      case "upstream_error":
        return i18n._(msg({ message: `${ph({ name })} didn’t respond. Try again.` }));
      case "credential_exists":
        return i18n._(
          msg({ message: `${ph({ name })} is already connected. Replace its key instead.` }),
        );
      case "credential_in_use":
        return t`A model in use still needs this key. Pick a replacement first.`;
      case "no_credential":
        return t`This key is no longer connected.`;
      case "session_invalid":
        return t`Your sign-in has expired. Sign in again to continue.`;
      case "server_error":
        return t`Bot couldn’t process this request. Try again later.`;
      case "unknown":
        return t`Couldn’t reach Bot. Check your connection and try again.`;
    }
  };
}

/** 状态变化时刻：今天只写时分，更早的带上日期。 */
export function useStatusSince(): (iso: string) => string {
  const { i18n } = useLingui();
  return (iso) => statusSinceText(i18n, iso);
}

/** 失效凭证的一行状态：「Not working · since 10:42」。 */
export function useCredentialStatusLine(): (
  status: Exclude<CredentialStatus, "ok">,
  since: string,
) => string {
  const { i18n } = useLingui();
  return (status, since) =>
    status === "invalid_key"
      ? i18n._(msg({ message: `Not working · since ${ph({ since })}` }))
      : i18n._(msg({ message: `Out of credit · since ${ph({ since })}` }));
}

export function useRegionLabel(): (region: ProviderRegion) => string {
  const { t } = useLingui();
  return (region) => (region === "cn" ? t`China` : t`International`);
}
