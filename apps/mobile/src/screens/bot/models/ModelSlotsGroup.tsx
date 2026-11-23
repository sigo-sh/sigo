// 「Models in use」（稿 `mobile-bot-models` + `mobile-bot-models-sheet-slot`）：两个槽各选「凭证 + 模型」，sheet 按服务商分组。改槽服务端要
// 重新验活：sheet 留着说明进行中和失败，成功才收起；中途划走了，页面上照样有进度和失败原因（原选择不变）。
import { Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ModelSlot } from "@sigla/agent-tooling";
import {
  useSetBotModelSlots,
  type BotCredential,
  type ModelSlotChoice,
  type ModelSlots,
} from "@sigla/model-access";
import {
  BotCredentialError,
  slotChoiceLabel,
  slotChoiceValue,
  slotCredential,
  slotModelGroups,
  slotSwitchView,
  withSlotChoice,
} from "@sigla/model-access/shell";

import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  FieldError,
  SettingsGroup,
  SettingsRow,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  Spinner,
} from "../../../ui";
import { useOwnerSessionSheet } from "../useOwnerSessionSheet";
import { useCredentialFailureMessage } from "./credentialCopy";
import { ModelChoiceGroups } from "./ModelChoiceGroups";

const SLOTS: readonly ModelSlot[] = ["chat", "check"];

export function ModelSlotsGroup({
  session,
  credentials,
  slots,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots;
}) {
  const { t, i18n } = useLingui();
  const failureMessage = useCredentialFailureMessage();
  const update = useSetBotModelSlots(session);
  const sheet = useOwnerSessionSheet<ModelSlot>(session);
  const target = update.isPending || update.isError ? (update.variables ?? null) : null;
  const pending = update.isPending ? target : null;
  const shown = pending ?? slots;

  // 改的是哪个槽 = 最近一次打开的 sheet：写成功后要等读回，这段时间 slots 已是新值，从差异反推会判错槽
  const slot = sheet.subject;
  const labels =
    slot === null || target === null ? null : slotSwitchView(credentials, slots, slot, target);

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

  const pendingModel = pending === null ? null : (labels?.model ?? null);
  const switching = () => {
    if (pendingModel === null) return null;
    const model = pendingModel;
    return slot === "chat"
      ? i18n._(msg({ message: `Switching chat model to ${ph({ model })}…` }))
      : i18n._(msg({ message: `Switching watch model to ${ph({ model })}…` }));
  };
  const checking = () => {
    if (pendingModel === null) return null;
    const model = pendingModel;
    return i18n._(msg({ message: `Checking ${ph({ model })} with your key…` }));
  };

  const switchingText = switching();
  const failureText = failure();

  const choose = (choice: ModelSlotChoice) => {
    if (slot === null) return;
    if (slotChoiceValue(choice) === slotChoiceValue(slots[slot])) {
      sheet.controller.confirm();
      return;
    }
    update.mutate(withSlotChoice(slots, slot, choice), {
      onSuccess: () => sheet.controller.confirm(),
    });
  };

  return (
    <View className="gap-[7px]">
      <SettingsGroup caption={t`Models in use`}>
        {SLOTS.map((item) => (
          <SlotRow
            key={item}
            slot={item}
            credentials={credentials}
            choice={shown[item]}
            status={slotCredential(credentials, shown, item)?.status ?? "ok"}
            disabled={update.isPending}
            onPress={() => {
              update.reset();
              void sheet.present(item);
            }}
          />
        ))}
      </SettingsGroup>
      {switchingText !== null && (
        <Text accessibilityRole="text" className="px-gutter text-label text-text-3">
          {switchingText}
        </Text>
      )}
      {failureText !== null && (
        <FieldError testID="bot-models-slot-error" className="px-gutter">
          {failureText}
        </FieldError>
      )}
      <Text className="px-gutter text-label text-text-3">
        {t`Models can come from different providers. A cheaper watch model keeps routines that run often affordable.`}
      </Text>
      <Sheet controller={sheet.controller} surface="grouped" testID="bot-model-slot-sheet">
        {slot !== null && (
          <SlotSheetBody
            slot={slot}
            credentials={credentials}
            choice={shown[slot]}
            checkingText={checking()}
            failureText={failureText}
            disabled={update.isPending}
            onChoose={choose}
          />
        )}
      </Sheet>
    </View>
  );
}

function SlotRow({
  slot,
  credentials,
  choice,
  status,
  disabled,
  onPress,
}: {
  readonly slot: ModelSlot;
  readonly credentials: readonly BotCredential[];
  readonly choice: ModelSlotChoice;
  readonly status: BotCredential["status"];
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const { t } = useLingui();
  const paused =
    status === "invalid_key"
      ? t`Paused · Key not working`
      : status === "out_of_credit"
        ? t`Paused · Out of credit`
        : null;
  // 自定义端点上的下单每笔都要确认（ADR-0241 §5，同 Web），选中时替换用途说明
  const custom = credentials.find((item) => item.id === choice.credentialId)?.provider === "custom";
  const purpose = custom
    ? t`Every order needs your confirmation`
    : slot === "chat"
      ? t`For chat and most routines`
      : t`For routines that run often`;
  return (
    <SettingsRow
      testID={`bot-model-${slot}`}
      // SettingsGroup 只给直接子行补 last；这里隔着 SlotRow，自己写
      last={slot === "check"}
      label={slot === "chat" ? t`Chat model` : t`Watch model`}
      sub={
        paused === null ? purpose : <Text className="mt-0.5 text-label text-warning">{paused}</Text>
      }
      value={slotChoiceLabel(credentials, choice)}
      chevron
      trailingDot={paused !== null}
      accessibilityRole="button"
      accessibilityLabel={slot === "chat" ? t`Choose chat model` : t`Choose watch model`}
      {...(disabled ? {} : { onPress })}
    />
  );
}

function SlotSheetBody({
  slot,
  credentials,
  choice,
  checkingText,
  failureText,
  disabled,
  onChoose,
}: {
  readonly slot: ModelSlot;
  readonly credentials: readonly BotCredential[];
  readonly choice: ModelSlotChoice;
  readonly checkingText: string | null;
  readonly failureText: string | null;
  readonly disabled: boolean;
  readonly onChoose: (choice: ModelSlotChoice) => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  return (
    <View testID="bot-model-slot-body">
      <SheetHeader title={slot === "chat" ? t`Chat model` : t`Watch model`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[14px] px-gutter pb-[16px] pt-2"
      >
        {checkingText !== null && (
          <View className="flex-row items-center gap-2 px-gutter">
            <Spinner tone="neutral" />
            <Text className="flex-1 text-label text-muted-foreground">{checkingText}</Text>
          </View>
        )}
        {failureText !== null && (
          <FieldError testID="bot-model-slot-sheet-error" className="px-gutter">
            {failureText}
          </FieldError>
        )}
        <ModelChoiceGroups
          label={slot === "chat" ? t`Chat model` : t`Watch model`}
          groups={slotModelGroups(credentials)}
          value={choice}
          disabled={disabled}
          testIdPrefix={`bot-model-${slot}`}
          onChoose={onChoose}
        />
      </SheetScrollView>
    </View>
  );
}
