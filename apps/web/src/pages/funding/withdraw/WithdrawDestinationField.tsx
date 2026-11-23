/**
 * WithdrawDestinationField — USDC 提现表单的目的地行（ADR-0160）。
 *
 * 外部钱包：固定已连钱包（稿 Destination 行，`Connected wallet`）。
 * 内嵌钱包：必填输入框，实时显示内核校验结果（格式 / 会丢币的协议地址 / 自身 master 警示）
 * 与制裁闸结论（命中 / 读取失败分开说，后者给重试）。表单态由 `useWithdrawDestinationEntry` 持有。
 */
import { Trans, useLingui } from "@lingui/react/macro";
import { Wallet } from "lucide-react";

import type { WithdrawDestinationEntry } from "@sigla/funds";
import { shortenAddress } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupInput } from "@sigla/uikit/ui/input-group";

import { withdrawDestinationIssueText } from "./withdrawDestinationText";

interface Props {
  readonly entry: WithdrawDestinationEntry;
}

export function WithdrawDestinationField({ entry }: Props) {
  const { t, i18n } = useLingui();

  if (entry.mode === "connected-wallet") {
    return (
      <Field className="gap-1.5">
        <FieldLabel className="text-muted-foreground text-label leading-4 font-normal">
          {t`Destination`}
        </FieldLabel>
        <div
          className="bg-fill-2 border-input-well-edge rounded-container flex items-center gap-2 border px-3.5 py-[11px]"
          data-testid="withdraw-destination"
        >
          <span className="bg-fill-2 text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-full">
            <Wallet className="size-3" aria-hidden="true" />
          </span>
          <span
            className="text-foreground text-label leading-4 font-normal"
            title={entry.address ?? undefined}
          >
            {shortenAddress(entry.address ?? undefined) || "—"}
          </span>
          <span className="text-muted-foreground text-label ml-auto leading-4 font-normal whitespace-nowrap">
            {t`Connected wallet`}
          </span>
        </div>
      </Field>
    );
  }

  const issueText = withdrawDestinationIssueText(i18n, entry.issue);
  const status = entry.screening.status;

  return (
    <Field className="gap-1.5" data-invalid={issueText !== null}>
      <FieldLabel
        htmlFor="withdraw-destination-input"
        className="text-muted-foreground text-label leading-4 font-normal"
      >
        {t`Destination address`}
      </FieldLabel>
      <InputGroup>
        <InputGroupInput
          id="withdraw-destination-input"
          autoComplete="off"
          spellCheck={false}
          data-testid="withdraw-destination-input"
          value={entry.value}
          aria-invalid={issueText !== null}
          onChange={(event) => entry.setValue(event.currentTarget.value)}
        />
      </InputGroup>
      {issueText !== null && <FieldError>{issueText}</FieldError>}
      {status === "sanctioned" && (
        <p
          className="text-short text-label leading-4"
          role="alert"
          data-testid="withdraw-destination-sanctioned"
        >
          <Trans>This address can&apos;t receive withdrawals.</Trans>
        </p>
      )}
      {status === "unavailable" && (
        <div
          className="text-short text-label flex items-center justify-between gap-2 leading-4"
          role="alert"
          data-testid="withdraw-destination-unavailable"
        >
          <Trans>
            We couldn&apos;t verify this address right now, so it can&apos;t be used yet. Try again.
          </Trans>
          <Button variant="secondary" size="small" onClick={entry.screening.recheck}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      )}
    </Field>
  );
}
