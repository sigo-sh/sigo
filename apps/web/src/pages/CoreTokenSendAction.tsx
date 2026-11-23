import { Trans, useLingui } from "@lingui/react/macro";

import type { CoreTokenSendSpotAsset } from "@sigla/funds";
import { Button } from "@sigla/uikit/ui/button";

export interface CoreTokenSendAvailability {
  readonly isEnabled: boolean;
  /** 没有 master wallet（如未登录或仅有 agent 授权）时，本能力无法签名。 */
  readonly isMasterRequired: boolean;
}

interface CoreTokenSendActionProps {
  readonly asset: CoreTokenSendSpotAsset | null;
  readonly coin: string;
  readonly availability: CoreTokenSendAvailability | undefined;
  readonly onSend: () => void;
}

/** Trade 与 Portfolio 共用的 Send 入口，确保 metadata 与 master wallet 两条口径一致。 */
export function CoreTokenSendAction({
  asset,
  coin,
  availability,
  onSend,
}: CoreTokenSendActionProps) {
  const { t } = useLingui();

  if (asset === null) {
    const reason = t`Send metadata is unavailable`;
    return (
      <span className="text-muted-foreground/40 text-label" title={reason}>
        {reason}
      </span>
    );
  }

  if (!availability?.isEnabled) {
    // 网络闸已随 SIGLA-418 的 testnet QA 解除，两网同开：唯一还会让入口不可用的具名理由
    // 就是没有 master wallet；剩下的（本页压根没接线）落到通用文案。
    const reason = availability?.isMasterRequired
      ? t`Sending is only available from your master account.`
      : t`Sending tokens is unavailable here`;
    return (
      <span className="text-muted-foreground/40 text-label" title={reason}>
        {reason}
      </span>
    );
  }

  return (
    <Button
      type="button"
      variant="link"
      size="small"
      data-testid={`core-token-send-action-${asset.tokenIndex}`}
      aria-label={`${t({ message: "Send", context: "token-send-action" })} ${coin}`}
      onClick={onSend}
    >
      <Trans context="token-send-action">Send</Trans>
    </Button>
  );
}
