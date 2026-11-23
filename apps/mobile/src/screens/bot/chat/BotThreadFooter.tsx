// 线程底栏（从 `BotThread` 拆出，控制组件长度）：浮在列表上的提示条 + 输入栏；量出自身高度回报给列表补底距。
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { MAX_SKILL_MENTIONS } from "@sigla/agent-tooling";
import {
  useSetBotModelAccess,
  type BotChat,
  type BotView,
  type ChatAttachment,
  type useBotModelAccess,
} from "@sigla/bot";
import type { chatInputBlock } from "@sigla/bot/shell";
import {
  chatTextOf,
  EMPTY_COMPOSER_DOC,
  plainTextOf,
  type ChatMessageView,
  type ComposerDoc,
  type ComposerTrigger,
} from "@sigla/chat-kernel";
import { useConnections } from "@sigla/connectors";
import { computerAllowanceNotice } from "@sigla/execution-target/shell";
import { useChecksUnavailable, useWebhookNotices } from "@sigla/routines";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useBotOfficialSkills, useBotSkills } from "@sigla/skills";
import { botConnectorGrantsOfViews, mentionableSkillsOf } from "@sigla/skills/shell";

import { ComposerInput, type ComposerInputHandle } from "../../../platform/chat/ComposerInput";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Callout,
  ChatComposer,
  ReplyPreview,
  TriggerPicker,
  type ChatComposerAttachment,
  type TriggerPickerOption,
} from "../../../ui";
import { useChatResumesPlaceholder } from "../allowanceCopy";
import { officialSkillCopyOf } from "../officialSkillCopy";
import { useChatRejectMessage } from "./chatCopy";
import { AllowanceExhaustedNotice } from "./notices/AllowanceExhaustedNotice";
import { ComputerAllowanceNotice } from "./notices/ComputerAllowanceNotice";
import { HostedBusyNotice } from "./notices/HostedBusyNotice";
import { KeyInvalidNotice } from "./notices/KeyInvalidNotice";
import { RoutinesPausedNotice } from "./notices/RoutinesPausedNotice";
import { WebhookDayNotice } from "./notices/WebhookDayNotice";
import { sendMessage } from "./thread/sendMessage";
import { TraderChip } from "./TraderChip";
import { outboundWithUpload, uploadSizeLabel } from "./upload/uploadCopy";
import { useComposerUpload } from "./upload/useComposerUpload";

const NO_ATTACHMENTS: readonly ChatAttachment[] = [];

export function BotThreadFooter({
  chat,
  session,
  botId,
  bot,
  demand,
  inputBlock,
  locked,
  modelAccess,
  composerKey,
  composerDraft,
  editing,
  editError,
  onSaveEdit,
  onCancelEdit,
  initialAttachments,
  injectedDraft,
  onOpenModelSettings,
  onOpenRoutine,
  replyTo,
  onCancelReply,
}: {
  chat: BotChat;
  session: UserSessionMetadata;
  botId: string;
  bot: BotView;
  demand: MarketDataDemand;
  inputBlock: ReturnType<typeof chatInputBlock>;
  locked: boolean;
  modelAccess: ReturnType<typeof useBotModelAccess>["data"];
  /** 换 key 重挂输入栏（自动发送草稿 / 编辑目标换了）。 */
  composerKey: string | number;
  composerDraft: string | undefined;
  /** 正在编辑一条消息（SIG-256）：底栏输入框回填正文，发送键变成保存。 */
  editing: boolean;
  /** 上一次保存失败的提示（服务端错误码映射后的文案）；不在编辑态 = null。 */
  editError: string | null;
  onSaveEdit: (text: string) => void;
  onCancelEdit: () => void;
  initialAttachments: readonly ChatAttachment[] | undefined;
  injectedDraft: { readonly text: string; readonly n: number } | null;
  onOpenModelSettings: () => void;
  onOpenRoutine: (routineId: string) => void;
  /** 正在回复的那条消息（SIG-250）；null = 不是回复。 */
  replyTo: ChatMessageView | null;
  onCancelReply: () => void;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const checksUnavailable = useChecksUnavailable(session, botId, demand);
  const webhookNotices = useWebhookNotices(session, botId, demand);
  const computerNotice = computerAllowanceNotice(modelAccess);
  const setAccess = useSetBotModelAccess(session);
  const resumesPlaceholder = useChatResumesPlaceholder();

  return (
    <>
      {/* 提示条也浮在消息上：垫一层屏底色，别让气泡文字从提示条周围透出来（没有提示时高 0） */}
      <View className="bg-background">
        {checksUnavailable && (
          <Callout testID="bot-checks-unavailable" tone="warning" className="mx-gutter mb-2">
            {t`Checks are temporarily unavailable. Your routines will retry automatically.`}
          </Callout>
        )}
        {webhookNotices.map((notice) => (
          <WebhookDayNotice key={notice.routineId} notice={notice} onOpenRoutine={onOpenRoutine} />
        ))}
        {inputBlock?.kind === "key" ? (
          <KeyInvalidNotice
            block={inputBlock}
            stopping={setAccess.isPending}
            failed={setAccess.isError}
            onStopUsingKey={() => setAccess.mutate("hosted")}
            onFixKey={onOpenModelSettings}
          />
        ) : inputBlock?.kind === "allowance" ? (
          <AllowanceExhaustedNotice
            resetsAt={inputBlock.resetsAt}
            onUseOwnKey={onOpenModelSettings}
          />
        ) : inputBlock?.kind === "busy" ? (
          <HostedBusyNotice onUseOwnKey={onOpenModelSettings} />
        ) : (
          <>
            {computerNotice !== null && (
              <ComputerAllowanceNotice
                resetsAt={computerNotice.resetsAt}
                onUpgrade={() => router.push("/bot-usage")}
              />
            )}
            {modelAccess?.usage.routinesPausedUntil != null && (
              <RoutinesPausedNotice until={modelAccess.usage.routinesPausedUntil} />
            )}
            <ThreadNotice chat={chat} onOpenModelSettings={onOpenModelSettings} />
          </>
        )}
      </View>
      <Composer
        key={composerKey}
        replyTo={replyTo}
        onCancelReply={onCancelReply}
        chat={chat}
        session={session}
        botId={botId}
        initialDraft={composerDraft}
        initialAttachments={initialAttachments}
        injectedDraft={injectedDraft}
        editing={editing}
        editError={editError}
        onSaveEdit={onSaveEdit}
        onCancelEdit={onCancelEdit}
        demand={demand}
        onOpenConnections={() => router.push("/bot-connections")}
        name={bot.name}
        locked={locked}
        lockedPlaceholder={
          inputBlock === null
            ? ""
            : inputBlock.kind === "key"
              ? t`Your API key needs attention`
              : inputBlock.kind === "busy"
                ? t`Your bot is busy`
                : resumesPlaceholder(inputBlock.resetsAt)
        }
      />
    </>
  );
}

function ThreadNotice({
  chat,
  onOpenModelSettings,
}: {
  chat: BotChat;
  onOpenModelSettings: () => void;
}) {
  const { t } = useLingui();
  const rejectMessage = useChatRejectMessage();
  if (chat.rejectReason !== null) {
    const fixable = chat.rejectReason !== "service_unavailable";
    return (
      <Callout
        testID="bot-chat-rejected"
        tone="warning"
        alert
        className="mx-gutter mb-2"
        {...(fixable
          ? {
              footer: (
                <Button variant="secondary" size="regular" onPress={onOpenModelSettings}>
                  {t`Model settings`}
                </Button>
              ),
            }
          : {})}
      >
        {rejectMessage(chat.rejectReason)}
      </Callout>
    );
  }
  if (chat.disconnected)
    return (
      <Callout
        testID="bot-chat-disconnected"
        tone="short"
        className="mx-gutter mb-2"
        footer={
          <Button variant="secondary" size="regular" onPress={chat.reconnect}>
            {t`Reconnect`}
          </Button>
        }
      >
        {t`Lost connection to your bot.`}
      </Callout>
    );
  if (chat.failed)
    return (
      <Callout testID="bot-chat-failed" tone="short" className="mx-gutter mb-2">
        {t`The reply didn’t finish. See run details for the reason.`}
      </Callout>
    );
  return null;
}

function Composer({
  chat,
  session,
  botId,
  initialDraft,
  initialAttachments,
  injectedDraft,
  editing,
  editError,
  onSaveEdit,
  onCancelEdit,
  demand,
  onOpenConnections,
  name,
  locked,
  lockedPlaceholder,
  replyTo,
  onCancelReply,
}: {
  chat: BotChat;
  session: UserSessionMetadata;
  botId: string;
  /** 只在挂载时读（换草稿由宿主换 key 重挂）。 */
  initialDraft: string | undefined;
  /** 只在挂载时读：待发附件（发出一次即清空，只随那一条消息走）。 */
  initialAttachments: readonly ChatAttachment[] | undefined;
  /** 消息菜单「Save as skill」带来的草稿（每次点 `n` 递增，覆盖输入框内容让所有者点发送）。 */
  injectedDraft: { readonly text: string; readonly n: number } | null;
  /** 正在编辑一条消息（SIG-256）：底栏输入框回填正文，发送键变成保存。 */
  editing: boolean;
  /** 上一次保存失败的提示；不在编辑态 = null。 */
  editError: string | null;
  onSaveEdit: (text: string) => void;
  onCancelEdit: () => void;
  demand: MarketDataDemand;
  onOpenConnections: () => void;
  name: string;
  /** 输入栏锁住（托管额度耗尽，ADR-0239 §9）：不可编辑、不可发送。 */
  locked: boolean;
  /** 锁住时的占位（何时恢复）；不锁时不用。 */
  lockedPlaceholder: string;
  /** 正在回复的那条消息（SIG-250）；null = 不是回复。 */
  replyTo: ChatMessageView | null;
  onCancelReply: () => void;
}) {
  const { t, i18n } = useLingui();
  const [attachments, setAttachments] = useState(initialAttachments ?? NO_ATTACHMENTS);
  // 统一输入框（ADR-0365 §9，SIG-249）：正文 + skill entity，`/查询` 只是普通文字，选中后落成 entity。
  const [doc, setDoc] = useState<ComposerDoc>(() => ({ text: initialDraft ?? "", entities: [] }));
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const composerRef = useRef<ComposerInputHandle>(null);
  // 外部改写（发送后清空 / Save as skill 预填）要重挂原生输入框；打字走 onChangeDoc，不动 epoch。
  const [composerEpoch, setComposerEpoch] = useState(0);
  const plain = doc.text;
  const [seenInjected, setSeenInjected] = useState(injectedDraft?.n ?? 0);
  if (injectedDraft !== null && injectedDraft.n !== seenInjected) {
    setSeenInjected(injectedDraft.n);
    setDoc({ text: injectedDraft.text, entities: [] });
    setComposerEpoch((epoch) => epoch + 1);
  }
  // `/` 技能候选：本 bot 可见、启用（含仅点名的与官方条目）；需要的连接不满足的置灰说明。
  const skills = useBotSkills(session, demand);
  const official = useBotOfficialSkills(session, demand).data ?? [];
  const connections = useConnections(session, demand);
  const skillLoading = skills.data === undefined || connections.data === undefined;
  const pickedSkillIds = doc.entities.flatMap((entity) =>
    entity.kind === "skill" ? [entity.skillId] : [],
  );
  const skillCandidates =
    trigger?.char !== "/" || skillLoading
      ? []
      : mentionableSkillsOf(
          skills.data ?? [],
          botId,
          botConnectorGrantsOfViews(connections.data ?? [], botId),
          trigger.query,
          official,
        );
  const fullSkills = pickedSkillIds.length >= MAX_SKILL_MENTIONS;
  const pickedSkillIdSet = new Set(pickedSkillIds);
  const skillOptions: readonly TriggerPickerOption[] = skillCandidates.slice(0, 6).map((skill) => {
    const officialCopy = skill.officialKey === null ? null : officialSkillCopyOf(skill.officialKey);
    return {
      id: skill.name,
      label: `/${skill.name}`,
      hint:
        officialCopy === null ? (skill.title ?? skill.description) : i18n._(officialCopy.summary),
      selected: pickedSkillIdSet.has(skill.skillId),
      disabled: skill.unmet.length > 0 || pickedSkillIdSet.has(skill.skillId) || fullSkills,
      ...(skill.unmet.length === 0
        ? {}
        : {
            note: `${t`Needs a connection your bot doesn’t have:`} ${skill.unmet
              .map((item) => `${item.connector} (${item.level})`)
              .join(", ")}`,
          }),
    };
  });
  const pickSkill = (option: TriggerPickerOption) => {
    const skill = skillCandidates.find((candidate) => candidate.name === option.id);
    if (skill === undefined) return;
    if (
      composerRef.current?.insert({
        kind: "skill",
        text: `/${skill.name}`,
        ref: skill.skillId,
        skillVersion: skill.version,
      }) !== false
    )
      composerRef.current?.focus();
  };
  const uploader = useComposerUpload(session, botId);
  const upload = uploader.upload;
  // chip 右侧说明与下方一行：大小 / 上传中，超限与失败换成错误文案并描红（稿 `MobileChatComposer` attachment 三态）
  const uploadView: ChatComposerAttachment | null =
    upload === null
      ? null
      : {
          fileName: upload.fileName,
          detail: upload.state === "uploading" ? t`Uploading…` : uploadSizeLabel(upload.sizeBytes),
          note:
            upload.state === "too_large"
              ? t`Too large to upload. Files can be up to 25 MB.`
              : upload.state === "failed"
                ? t`Upload failed. Try again.`
                : t`Your bot reads uploaded files, and they may show up in the chat. Don’t upload private keys or passwords.`,
          invalid: upload.state === "too_large" || upload.state === "failed",
          onRemove: uploader.removeUpload,
        };

  const send = () => {
    if (editing) {
      const text = plain.trim();
      if (text === "") return;
      onSaveEdit(text);
      return;
    }
    const path = upload?.state === "ready" ? upload.path : null;
    const skillMentions = doc.entities.flatMap((entity) =>
      entity.kind === "skill"
        ? [
            {
              skillId: entity.skillId,
              version:
                entity.version ??
                skills.data?.find((skill) => skill.skillId === entity.skillId)?.currentVersion ??
                1,
            },
          ]
        : [],
    );
    if (
      sendMessage(
        chat,
        outboundWithUpload(plain.trim(), path),
        locked,
        attachments,
        skillMentions,
        replyTo,
      )
    ) {
      setDoc(EMPTY_COMPOSER_DOC);
      setComposerEpoch((epoch) => epoch + 1);
      setTrigger(null);
      setAttachments(NO_ATTACHMENTS);
      onCancelReply();
      uploader.removeUpload();
    }
  };

  return (
    <>
      {editing && (
        <View className="flex-row items-center justify-between gap-2 px-gutter pb-1.5">
          <Text className="text-caption text-text-3">{t`Editing message`}</Text>
          <Button variant="link" size="small" onPress={onCancelEdit}>
            {t`Cancel`}
          </Button>
        </View>
      )}
      {editing && editError !== null && (
        <Text testID="bot-message-edit-error" className="px-gutter pb-1.5 text-caption text-short">
          {editError}
        </Text>
      )}
      {!editing &&
        attachments.map((attachment) =>
          attachment.kind === "trader" ? (
            <View key={attachment.address} className="px-gutter pb-1.5">
              <TraderChip
                testID="bot-composer-trader"
                userId={attachment.userId}
                address={attachment.address}
                onRemove={() => setAttachments(NO_ATTACHMENTS)}
              />
            </View>
          ) : null,
        )}
      {trigger?.char === "/" && !locked && !editing && (
        <TriggerPicker
          testID="skill-mention-picker"
          title={t`Skills`}
          options={skillOptions}
          loading={skillLoading}
          emptyText={t`No skills match. Your bot can only use enabled skills that are visible to it.`}
          footer={
            <>
              {fullSkills && (
                <Text className="text-caption text-text-3">{t`Up to 3 skills per message.`}</Text>
              )}
              {skillCandidates.some((skill) => skill.unmet.length > 0) && (
                <Button variant="link" size="small" onPress={onOpenConnections}>
                  {t`Open connections`}
                </Button>
              )}
            </>
          }
          onPick={pickSkill}
        />
      )}
      {replyTo !== null && (
        <View className="px-gutter pb-1.5">
          <ReplyPreview
            authorName={replyTo.author.kind === "bot" ? name : t`You`}
            excerpt={replyTextOf(replyTo)}
            onCancel={onCancelReply}
          />
        </View>
      )}
      <ChatComposer
        testID="bot-composer"
        placeholder={
          editing
            ? t`Edit message`
            : locked
              ? lockedPlaceholder
              : i18n._(msg({ message: `Message ${ph({ name })}` }))
        }
        locked={locked}
        sendLabel={editing ? t`Save` : t({ message: "Send", context: "chat-send" })}
        stopLabel={t`Stop`}
        value={plain}
        onChangeText={(text) => setDoc(text === "" ? EMPTY_COMPOSER_DOC : { text, entities: [] })}
        field={
          <ComposerInput
            key={`bot-composer-${String(composerEpoch)}`}
            ref={composerRef}
            doc={doc}
            onChangeDoc={setDoc}
            onTriggerChange={editing ? () => undefined : setTrigger}
            placeholder={
              editing
                ? t`Edit message`
                : locked
                  ? lockedPlaceholder
                  : i18n._(msg({ message: `Message ${ph({ name })}` }))
            }
            editable={!locked}
            testID="bot-composer-input"
          />
        }
        busy={editing ? false : chat.busy}
        ready={chat.ready}
        attachment={editing ? null : uploadView}
        {...(locked || editing
          ? {}
          : {
              onPickUpload: { label: t`Upload a file`, onPress: () => void uploader.pickUpload() },
            })}
        onSend={send}
        onStop={chat.stop}
      />
    </>
  );
}

/** 引用条上的摘录（纯文字）；没有文字 = null（组件画占位）。 */
function replyTextOf(message: ChatMessageView): string | null {
  const text = chatTextOf(message);
  return text === null ? null : plainTextOf(text);
}
