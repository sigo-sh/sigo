// 「Models in use」（稿 `web-bot-models`）：两个槽各选「凭证 + 模型」，下拉按服务商分组。改槽服务端要重新验活，进行中显示目标模型，
// 失败时原选择不变并写明原因。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ModelSlot } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import {
  useSetBotModelSlots,
  type BotCredential,
  type ModelSlotChoice,
  type ModelSlots,
} from "@sigla/model-access";
import {
  BotCredentialError,
  credentialLabel,
  parseSlotChoiceValue,
  slotChoiceLabel,
  slotChoiceValue,
  slotCredential,
  slotModelGroups,
  slotSwitchView,
  withSlotChoice,
} from "@sigla/model-access/shell";
import { SettingsGroup, SettingsRow } from "@sigla/uikit";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import { useCredentialFailureMessage } from "./credentialCopy";
import { ProviderLogo } from "./ProviderLogo";

const SLOTS: readonly ModelSlot[] = ["chat", "check"];

export function ModelSlotsCard({
  session,
  credentials,
  slots,
}: {
  readonly session: BotOwnerSession;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots;
}) {
  const { t, i18n } = useLingui();
  const failureMessage = useCredentialFailureMessage();
  const update = useSetBotModelSlots(session);
  // 改的是哪个槽 = 最近一次选的那行：写成功后要等读回，这段时间 slots 已是新值，从差异反推会判错槽
  const [slot, setSlot] = useState<ModelSlot>("chat");
  const target = update.isPending || update.isError ? (update.variables ?? null) : null;
  const pending = update.isPending ? target : null;
  const shown = pending ?? slots;
  const labels = target === null ? null : slotSwitchView(credentials, slots, slot, target);

  const failure = () => {
    if (labels === null || !update.isError) return null;
    const { model, current, provider } = labels;
    const reason =
      update.error instanceof BotCredentialError
        ? failureMessage(update.error.failure, provider)
        : t`Couldn’t reach Bot. Check your connection and try again.`;
    return slot === "chat"
      ? i18n._(
          msg({
            message: `Couldn’t switch to ${ph({ model })}, so chat stays on ${ph({ current })}. ${ph({ reason })}`,
          }),
        )
      : i18n._(
          msg({
            message: `Couldn’t switch to ${ph({ model })}, so the watch model stays on ${ph({ current })}. ${ph({ reason })}`,
          }),
        );
  };

  const switching = () => {
    if (pending === null || labels === null) return null;
    const { model } = labels;
    return slot === "chat"
      ? i18n._(msg({ message: `Switching chat model to ${ph({ model })}…` }))
      : i18n._(msg({ message: `Switching watch model to ${ph({ model })}…` }));
  };

  const switchingText = switching();
  const failureText = failure();

  return (
    <div className="flex flex-col gap-2">
      <span className="text-label text-muted-foreground font-medium">{t`Models in use`}</span>
      <SettingsGroup>
        {SLOTS.map((item) => (
          <SlotRow
            key={item}
            slot={item}
            credentials={credentials}
            choice={shown[item]}
            status={slotCredential(credentials, slots, item)?.status ?? "ok"}
            disabled={update.isPending}
            onChoose={(choice) => {
              setSlot(item);
              update.mutate(withSlotChoice(slots, item, choice));
            }}
          />
        ))}
      </SettingsGroup>
      {switchingText !== null && (
        <span role="status" className="text-label text-muted-foreground">
          {switchingText}
        </span>
      )}
      {failureText !== null && (
        <span
          role="alert"
          data-testid="bot-models-slot-error"
          className="text-label text-destructive"
        >
          {failureText}
        </span>
      )}
      <span className="text-label text-muted-foreground">
        {t`Models can come from different providers. A cheaper watch model keeps routines that run often affordable.`}
      </span>
    </div>
  );
}

function SlotRow({
  slot,
  credentials,
  choice,
  status,
  disabled,
  onChoose,
}: {
  readonly slot: ModelSlot;
  readonly credentials: readonly BotCredential[];
  readonly choice: ModelSlotChoice;
  readonly status: BotCredential["status"];
  readonly disabled: boolean;
  readonly onChoose: (choice: ModelSlotChoice) => void;
}) {
  const { t } = useLingui();
  const label = slot === "chat" ? t`Chat model` : t`Watch model`;
  const credential = credentials.find((item) => item.id === choice.credentialId);
  // 自定义端点上的下单每笔都要确认（ADR-0241 §5），选中时替换用途说明
  const purpose =
    credential?.provider === "custom"
      ? t`Every order needs your confirmation`
      : slot === "chat"
        ? t`For chat and most routines`
        : t`For routines that run often`;
  const paused =
    status === "invalid_key"
      ? t`Paused · Key not working`
      : status === "out_of_credit"
        ? t`Paused · Out of credit`
        : null;
  const from = credential === undefined ? "" : ` · ${credentialLabel(credential)}`;

  return (
    <SettingsRow
      label={label}
      description={paused === null ? purpose : <span className="text-warning">{paused}</span>}
    >
      <Select
        value={slotChoiceValue(choice)}
        disabled={disabled}
        onValueChange={(value) => {
          const next = parseSlotChoiceValue(value);
          if (next !== null) onChoose(next);
        }}
      >
        <SelectTrigger
          aria-label={slot === "chat" ? t`Choose chat model` : t`Choose watch model`}
          data-testid={`bot-model-${slot}`}
          variant="filled"
          className="rounded-control text-body h-8.5 w-40 min-w-0 px-2.5 sm:w-63"
        >
          <SelectValue>
            <span className="truncate">{`${slotChoiceLabel(credentials, choice)}${from}`}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {slotModelGroups(credentials).map((group) => (
            <SelectGroup key={group.credentialId}>
              <SelectLabel className="flex items-center gap-1.5">
                <ProviderLogo provider={group.provider} size={16} />
                {group.label}
              </SelectLabel>
              {group.models.map((model) => (
                <SelectItem
                  key={model.modelId}
                  value={slotChoiceValue({
                    credentialId: group.credentialId,
                    modelId: model.modelId,
                  })}
                  data-testid={`bot-model-${slot}-${model.modelId}`}
                >
                  {model.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}
