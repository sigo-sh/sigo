// 自加 MCP 失败码 → 文案（SIGLA-2405；对齐 web `customMcpCopy`）：添加屏与复核屏共用。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { customMcpFailureOf } from "@sigla/connectors/shell";

/** 一次失败给所有者看的一句话；`plan_limit` 带本档上限与升级引导。 */
export function useCustomMcpErrorText(): (error: unknown) => string {
  const { t, i18n } = useLingui();
  return (error) => {
    const known = customMcpFailureOf(error);
    switch (known?.failure) {
      case "invalid_url":
      case "too_long":
        return t`Enter the server’s full URL.`;
      case "not_https":
        return t`The URL must start with https://.`;
      case "port_not_allowed":
        return t`Use the server’s standard https address without a port.`;
      case "credentials_in_url":
        return t`Remove the user name and password from the URL. Use an API key instead.`;
      case "fragment_not_allowed":
        return t`Remove the part after # from the URL.`;
      case "host_not_allowed":
        return t`This address can’t be used. Use a public domain name.`;
      case "invalid_auth":
        return t`Use “Authorization” or a header name starting with X-, and enter the key.`;
      case "unreachable":
        return t`Couldn’t connect to this MCP server. Check the URL and key.`;
      case "no_tools":
        return t`This server has no tools.`;
      case "plan_limit":
        return known.max === null
          ? t`You’ve reached your plan’s limit of custom MCP servers.`
          : i18n._(
              msg({
                message: `Your plan includes ${ph({ max: known.max })} custom MCP server(s). Upgrade to Pro for up to 10, or remove one first.`,
              }),
            );
      case "invalid_slug":
        return t`Use 1–24 lowercase letters, numbers or dashes.`;
      case "slug_taken":
        return t`Another server already uses this name.`;
      case "invalid_note":
        return t`Keep the note under 200 characters, on one line.`;
      case "snapshot_changed":
        return t`The server’s tools changed while you were reviewing. Review them again.`;
      case "authorization_required":
        return t`Your sign-in expired or the URL changed. Sign in again.`;
      case "auth_server_invalid":
        return t`This server doesn’t offer a sign-in Sigla can use. Try an API key instead.`;
      case "money_locked":
        return t`Tools that may move money must stay on Send.`;
      case "oversized":
        return t`A tool that is too large can’t be enabled.`;
      case "too_many_enabled":
        return t`Too many tools are enabled for one server.`;
      case "unknown_tool":
      case "not_found":
        return t`This server is no longer available.`;
      case undefined:
        return t`Something went wrong. Please try again.`;
    }
  };
}
