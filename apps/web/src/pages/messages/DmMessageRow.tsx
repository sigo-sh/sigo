// 私信线程里的一行消息（从 `DmThread` 拆出，SIG-242 收口）：消息视图 → `@sigla/widgets/chat` 的 `MessageRow`，
// 私信专属块经插槽注入（分享卡 / 图片 / Seen / 请求标记 / 密钥拦截 / 撤回报错）。只搬 JSX，行为与在 `DmThread` 内联时一致。
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

import {
  chatTextOf,
  EMPTY_COMPOSER_DOC,
  plainTextOf,
  richTextEntitiesOf,
  type ChatAction,
  type ChatMessageView,
  type ComposerDoc,
  type Entity,
} from "@sigla/chat-kernel";
import type { DirectConversation } from "@sigla/social";
import { directChatAttachmentsOf, DM_QUICK_REACTIONS } from "@sigla/social/shell";
import { InlineEditor, MessageRow } from "@sigla/widgets/chat";

import { DmAttachments } from "./DmAttachments";

export function DmMessageRow({
  message,
  selfId,
  dm,
  lastMineId,
  seenLastMine,
  editing,
  editErrorCode,
  unsendErrorCode,
  onAction,
  onReact,
  onSaveEdit,
  onCancelEdit,
  onOpenEntity,
  isEntityOpenable,
  secretNotice,
}: {
  readonly message: ChatMessageView;
  readonly selfId: string;
  readonly dm: DirectConversation;
  readonly lastMineId: string | undefined;
  readonly seenLastMine: boolean;
  readonly editing: boolean;
  /** 当前这条消息的编辑失败码（别的消息的错不显示在这里）。 */
  readonly editErrorCode: string | null;
  /** 当前这条消息的撤回失败码。 */
  readonly unsendErrorCode: string | null;
  readonly onAction: (action: ChatAction) => void;
  readonly onReact: (emoji: string) => void;
  readonly onSaveEdit: (draft: ComposerDoc) => void;
  readonly onCancelEdit: () => void;
  readonly onOpenEntity: (entity: Entity) => void;
  readonly isEntityOpenable: (entity: Entity) => boolean;
  readonly secretNotice: (
    text: string,
  ) => { readonly node: ReactNode; readonly blocked: boolean } | null;
}) {
  const { t } = useLingui();
  const mine = message.author.id === selfId;
  const text = chatTextOf(message);
  return (
    <MessageRow
      message={message}
      mine={mine}
      actions={dm.thread.actionsOf(message)}
      quickReactions={DM_QUICK_REACTIONS}
      onAction={onAction}
      onReact={onReact}
      onOpenEntity={onOpenEntity}
      isEntityOpenable={isEntityOpenable}
      renderAttachments={(attachments) => (
        <DmAttachments
          conversationId={dm.conversationId}
          messageId={message.seq === null ? null : message.id}
          attachments={directChatAttachmentsOf(attachments)}
          blurred={dm.request.incoming && !mine}
          alignEnd={mine}
        />
      )}
      {...(editing
        ? {
            editor: (
              <InlineEditor
                initialDoc={
                  text === null
                    ? EMPTY_COMPOSER_DOC
                    : { text: plainTextOf(text), entities: richTextEntitiesOf(text) }
                }
                mine={mine}
                noticeOf={(value) => secretNotice(value)}
                error={
                  editErrorCode === null ? undefined : (
                    <p
                      data-testid="dm-message-edit-error"
                      className="text-caption text-destructive"
                    >
                      {editErrorCode === "EDIT_WINDOW_CLOSED"
                        ? t`Messages can only be edited in the first 15 minutes.`
                        : editErrorCode === "SECRET_IN_MESSAGE"
                          ? t`This message looks like a wallet secret, so it wasn’t saved.`
                          : t`Couldn’t save. Try again.`}
                    </p>
                  )
                }
                onCancel={onCancelEdit}
                onSave={onSaveEdit}
              />
            ),
          }
        : {})}
      labels={{
        ...(message.removed === "moderator" ? { removed: t`Removed by a moderator` } : {}),
        ...(message.statusReason === "peer-unreachable"
          ? { rejected: t`Not delivered. This person can’t receive your messages.` }
          : {}),
      }}
      meta={
        mine && message.status === "sent" ? (
          dm.request.outgoing ? (
            <span data-testid="dm-message-request" className="text-caption text-muted-foreground">
              {t`Sent as a request`}
            </span>
          ) : message.id === lastMineId && seenLastMine ? (
            <span data-testid="dm-message-seen" className="text-caption text-muted-foreground">
              {t`Seen`}
            </span>
          ) : null
        ) : null
      }
      footer={
        <>
          {unsendErrorCode !== null && (
            <p data-testid="dm-message-unsend-error" className="text-caption text-destructive">
              {unsendErrorCode === "UNSEND_WINDOW_CLOSED"
                ? t`Messages can only be unsent in the first 15 minutes.`
                : t`Couldn’t unsend the message. Try again.`}
            </p>
          )}
          {/* 我自己被运营标待审的私信（SIGLA-2344）：气泡下多一行 Under review（与群消息同一句）。 */}
          {message.underReview === "own" && (
            <p
              data-testid={`dm-held-mine-${message.seq}`}
              className="text-caption text-warning self-end"
            >
              {t`Under review · Only you and moderators can see this`}
            </p>
          )}
        </>
      }
    />
  );
}
