// 按服务商分组的模型单选（稿 `web-bot-models-dialog` · remove）：断开时选替代、换 key 时改选模型共用。
import { Fragment } from "react";

import type { ModelSlotChoice, SlotModelGroup } from "@sigla/model-access";
import { parseSlotChoiceValue, slotChoiceValue } from "@sigla/model-access/shell";
import { RadioGroup, RadioGroupRow } from "@sigla/uikit/ui/radio-group";

import { ProviderLogo } from "./ProviderLogo";

export function ModelChoiceList({
  label,
  groups,
  value,
  disabled,
  testIdPrefix,
  onChange,
}: {
  readonly label: string;
  readonly groups: readonly SlotModelGroup[];
  readonly value: ModelSlotChoice | null;
  readonly disabled: boolean;
  readonly testIdPrefix: string;
  readonly onChange: (choice: ModelSlotChoice) => void;
}) {
  return (
    <RadioGroup
      aria-label={label}
      data-testid={`${testIdPrefix}-list`}
      value={value === null ? "" : slotChoiceValue(value)}
      disabled={disabled}
      className="bg-fill-2 rounded-control flex flex-col gap-0.5 p-1"
      onValueChange={(next) => {
        const choice = parseSlotChoiceValue(next);
        if (choice !== null) onChange(choice);
      }}
    >
      {groups.map((group) => (
        <Fragment key={group.credentialId}>
          <span className="text-caption text-muted-foreground flex items-center gap-1.5 px-2 pt-1.5 pb-0.5">
            <ProviderLogo provider={group.provider} size={16} />
            {group.label}
          </span>
          {group.models.map((model) => (
            <RadioGroupRow
              key={model.modelId}
              value={slotChoiceValue({
                credentialId: group.credentialId,
                modelId: model.modelId,
              })}
              data-testid={`${testIdPrefix}-${model.modelId}`}
            >
              {model.label}
            </RadioGroupRow>
          ))}
        </Fragment>
      ))}
    </RadioGroup>
  );
}
