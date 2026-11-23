/**
 * `TrailingCloseActivationField` —— 持仓行 Trailing 弹窗的可选激活价（checkbox 控制显隐）。
 *
 * 官方是 checkbox，勾了才出现 `Activation Price (USDC)` 输入框，默认不勾 ⇒ wire 的
 * `activationPx` 为 `null`（`.scratch/hl-trailing-stop/FINDINGS.md` §5）。
 * 取消勾选时由 caller 一并清掉输入值，本层只渲染。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { FlatNumberField } from "@sigla/uikit/ui/flat";

export function TrailingCloseActivationField({
  enabled,
  price,
  error,
  onEnabledChange,
  onPriceChange,
}: {
  readonly enabled: boolean;
  readonly price: string;
  readonly error: string | undefined;
  readonly onEnabledChange: (enabled: boolean) => void;
  readonly onPriceChange: (price: string) => void;
}): JSX.Element {
  const { t } = useLingui();

  return (
    <div className="flex flex-col gap-2">
      <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-2">
        <Checkbox
          data-testid="trailing-close-activation-checkbox"
          checked={enabled}
          onCheckedChange={(checked) => onEnabledChange(checked === true)}
        />
        <span>
          <Trans>Activation Price</Trans>
        </span>
      </label>

      {enabled && (
        <FlatNumberField
          label={t`Activation Price`}
          layout="inline"
          size="md"
          testid="trailing-close-activation-input"
          value={price}
          error={error}
          onChange={onPriceChange}
          suffix={
            <span className="text-muted-foreground text-label">
              <Trans>USDC</Trans>
            </span>
          }
        />
      )}
    </div>
  );
}
