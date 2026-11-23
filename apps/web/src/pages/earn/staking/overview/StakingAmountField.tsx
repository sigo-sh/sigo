import { Trans } from "@lingui/react/macro";

import type { StakingAmountIssue } from "@sigla/staking";
import {
  isEditAcceptable,
  readInsertionHint,
  sanitizeNumberInput,
} from "@sigla/uikit/lib/number-input";
import { Field, FieldError } from "@sigla/uikit/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@sigla/uikit/ui/input-group";

interface StakingAmountFieldProps {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onMax: () => void;
  readonly issue: StakingAmountIssue | undefined;
  readonly disabled: boolean;
  readonly placeholder: string;
  readonly maxLabel: string;
  /** 输入允许的小数位（HYPE wei 精度，取自 `stakingAmountInputOf().decimals`）。 */
  readonly maxDecimals: number;
  /** 提交钮现随 issue 原生禁用,点不动了;失焦兜底曝光 FieldError（纵深防御,SIGLA-1372）。 */
  readonly onBlur?: () => void;
}

function IssueMessage({ issue }: { readonly issue: StakingAmountIssue }): React.ReactElement {
  switch (issue) {
    case "empty":
      return <Trans>Enter an amount</Trans>;
    case "nan":
      return <Trans>Enter a valid decimal amount</Trans>;
    case "non-positive":
      return <Trans>Amount must be greater than zero</Trans>;
    case "below-minimum":
      return <Trans>Amount is below the smallest protocol unit (1e-8 HYPE)</Trans>;
    case "exceeds-maximum":
      return <Trans>Amount cannot exceed the available balance</Trans>;
  }
}

export function StakingAmountField({
  id,
  value,
  onChange,
  onMax,
  issue,
  disabled,
  placeholder,
  maxLabel,
  maxDecimals,
  onBlur,
}: StakingAmountFieldProps): React.ReactElement {
  return (
    <Field data-invalid={issue !== undefined}>
      <InputGroup>
        <InputGroupInput
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onBlur={onBlur}
          onChange={(event) => {
            // 多字符插入（粘贴/拖放）整块闸 + 逐键清洗截 8 位小数（HYPE weiDecimals），对齐官方口径（SIGLA-1372）。
            const nextRaw = event.target.value;
            const acceptable = isEditAcceptable(
              value,
              nextRaw,
              { allowDecimal: true },
              readInsertionHint(event.nativeEvent),
            );
            if (!acceptable) return;
            onChange(sanitizeNumberInput(nextRaw, { allowDecimal: true, maxDecimals }));
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton type="button" disabled={disabled} onClick={onMax}>
            {maxLabel}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {issue !== undefined && (
        <FieldError>
          <IssueMessage issue={issue} />
        </FieldError>
      )}
    </Field>
  );
}
