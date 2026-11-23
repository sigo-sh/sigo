/**
 * 配对手机会话下「本设备签不了」的交接态（SIGLA-1800，ADR-0207）。
 *
 * 入口不藏：Deposit USDC / Stake / 账户类型仍可打开，但只给说明 +「在 Sigla App 完成」，
 * 不渲染会抛 `PhoneSignerUnsupportedError` 的提交钮。Unit 充值地址卡不经 master 签名，不走这里。
 */
import type { ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { Smartphone } from "lucide-react";

export function PhoneAppHandoff({
  children,
  address,
  testId = "phone-app-handoff",
}: {
  /** 动作专属说明（一句）。 */
  readonly children: ReactNode;
  /** 可选：展示 master 地址，方便用户在手机上核对同一账户。 */
  readonly address?: string | null | undefined;
  readonly testId?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-1 py-2 text-center" data-testid={testId}>
      <span className="bg-fill-2 text-foreground flex size-12 items-center justify-center rounded-full">
        <Smartphone className="size-5.5" aria-hidden="true" />
      </span>
      <p className="text-muted-foreground text-body-lg max-w-80 leading-5">{children}</p>
      <p className="text-foreground text-label leading-4 font-medium">
        <Trans>Complete this in the Sigla App on your phone.</Trans>
      </p>
      {address ? (
        <p
          className="text-muted-foreground text-label max-w-full leading-4 break-all tabular-nums"
          data-testid="phone-app-handoff-address"
        >
          {address}
        </p>
      ) : null}
    </div>
  );
}
