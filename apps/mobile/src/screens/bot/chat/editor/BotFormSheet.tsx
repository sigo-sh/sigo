// 新建 / 编辑 bot 的 sheet（SIGLA-1656；SIGLA-1955 拆开模板，稿 `mobile-bot-sheet-new` / `mobile-bot-sheet-form`）：导航栏 Cancel / Create（编辑 Done），名字空置灰。
// 新建只问名字和样子：大头像 + 名字 + 形状与颜色直接展开（打开时随机给），不填任务描述（空串服务端接受，去对话里说）；模板走独立的 Templates 屏。
// 编辑同样直接展开头像选择器，另保留任务描述（≤ 4000，上限常量与服务端同源，`@sigla/bot`）和底部删除（系统 action sheet 确认，SIGLA-1680）。
// 无凭证也能建 bot；建好由调用方选中它。
// 本件只是 body：承载它的原生 sheet 归触发点（`BotFormSheetHost`，ADR-0233），结局经 `onDone` 交回、由持有者在关闭完成后接导航。
import { useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useCreateBot, useUpdateBot, type BotApiFailure, type BotView } from "@sigla/bot";
import {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  BotApiError,
  randomBotAvatar,
} from "@sigla/bot/shell";

import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import {
  Card,
  Field,
  FieldError,
  SettingsRow,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  TextareaField,
} from "../../../../ui";
import { BotAvatar } from "../../BotAvatar";
import { BotAvatarPicker } from "./BotAvatarPicker";
import { useConfirmDeleteBot } from "./useConfirmDeleteBot";

function assertNever(value: never): never {
  throw new Error(`Unhandled BotApiFailure: ${String(value)}`);
}

function useBotFailureMessage(): (failure: BotApiFailure) => string {
  const { t } = useLingui();
  return (failure) => {
    switch (failure) {
      case "validation_error":
        return t`Check the name and instructions, then try again.`;
      case "bot_not_found":
        return t`This bot no longer exists.`;
      case "session_invalid":
        return t`Your sign-in has expired. Sign in again to continue.`;
      case "owner_storage_full":
        return t`Bot storage is full. Delete bots or files you no longer need, then try again.`;
      case "paused":
      case "connection_not_found":
      case "builtin_connection":
      case "alias_taken":
      case "connection_limit":
      case "draft_not_found":
      case "run_not_found":
      case "approval_not_pending":
      case "credential_unavailable":
      case "needs_authorization":
      case "unknown":
        return t`Couldn’t reach Bot. Check your connection and try again.`;
      default:
        return assertNever(failure);
    }
  };
}

function failureOf(error: unknown): BotApiFailure | null {
  if (error == null) return null;
  return error instanceof BotApiError ? error.failure : "unknown";
}

/** 表单的结局（确认值）：存好 · 删掉。取消不在此列（走 `onCancel`）。 */
export type BotFormResult =
  { readonly kind: "saved"; readonly botId: string } | { readonly kind: "deleted" };

export function BotFormSheet({
  session,
  bot,
  onDone,
  onCancel,
}: {
  session: UserSessionMetadata;
  /** 不传 = 新建。 */
  bot?: BotView;
  /** 结局恰好交回一次（持有者 `confirm`，关闭完成后结算）。 */
  onDone: (result: BotFormResult) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const failureMessage = useBotFailureMessage();
  const create = useCreateBot(session);
  const update = useUpdateBot(session);
  // 删除失败由共享门提示一次（toast），不进本表单的错误行
  const { confirmDelete, isDeleting } = useConfirmDeleteBot(session);
  const [name, setName] = useState(bot?.name ?? "");
  const [instructions, setInstructions] = useState(bot?.instructions ?? "");
  // 新建给随机初值（常规形状 × 色板），免得列表里一排同样的头像
  const [avatar, setAvatar] = useState(() => bot?.avatar ?? randomBotAvatar());
  const creating = bot === undefined;

  const trimmedName = name.trim();
  const valid = trimmedName.length > 0 && trimmedName.length <= BOT_NAME_MAX_LENGTH;
  const saving = create.isPending || update.isPending;
  const failure = failureOf(create.error ?? update.error);

  const done = (botId: string) => onDone({ kind: "saved", botId });

  const submit = () => {
    if (!valid || saving) return;
    const input = { name: trimmedName, instructions: instructions.trim(), avatar };
    if (bot === undefined) create.mutate(input, { onSuccess: (saved) => done(saved.botId) });
    else
      update.mutate(
        { botId: bot.botId, patch: input },
        { onSuccess: (saved) => done(saved.botId) },
      );
  };

  const onDelete = () => {
    if (bot === undefined || isDeleting) return;
    confirmDelete(bot, () => onDone({ kind: "deleted" }));
  };

  return (
    <View testID="bot-form-sheet">
      <SheetHeader
        title={bot === undefined ? t`New bot` : t`Edit bot`}
        cancel={{ label: t`Cancel`, onPress: onCancel, testID: "bot-form-cancel" }}
        done={{
          label: bot === undefined ? t`Create` : t`Done`,
          onPress: submit,
          testID: "bot-form-submit",
        }}
        doneDisabled={!valid || saving}
      />
      {/* 内容超出可用高度时内滚；登记为原生 scrollable，键盘弹出时滚到聚焦框 */}
      <SheetScrollView
        underHeader
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[24px] px-gutter pb-6 pt-[8px]"
      >
        <View className="items-center pt-[8px]">
          <BotAvatar testID="bot-form-avatar" avatar={avatar} size={120} />
        </View>
        <View className="gap-[7px]">
          <Field
            testID="bot-form-name"
            label={t`Name`}
            value={name}
            onChangeText={setName}
            mono={false}
            maxLength={BOT_NAME_MAX_LENGTH}
            autoCapitalize="sentences"
          />
          {creating && (
            <Text testID="bot-form-hint" className="px-gutter text-label text-text-3">
              {t`Next, tell it what to do in its chat.`}
            </Text>
          )}
        </View>
        <BotAvatarPicker value={avatar} onChange={setAvatar} />
        {!creating && (
          <TextareaField
            testID="bot-form-instructions"
            label={t`What should this bot do?`}
            placeholder={t`For example: watch my BTC position and warn me when margin gets tight.`}
            value={instructions}
            onChangeText={setInstructions}
            maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
          />
        )}
        {failure !== null && <FieldError>{failureMessage(failure)}</FieldError>}
        {bot !== undefined && (
          <View className="gap-[7px]">
            <Card pad="none" className="overflow-hidden">
              <SettingsRow
                testID="bot-form-delete"
                label={t`Delete bot`}
                destructive
                accessibilityRole="button"
                accessibilityState={{ disabled: isDeleting }}
                onPress={onDelete}
              />
            </Card>
            <Text className="px-gutter text-label text-text-3">
              {t`Deletes this bot with its conversation and routines.`}
            </Text>
          </View>
        )}
      </SheetScrollView>
    </View>
  );
}
