// 线程输入框：↵ 发送、⇧↵ 换行（输入法组词中的 ↵ 不发送）；在途时发送钮换成停止。
// 对话入口只有这一个：没有「新对话」，一 bot 恒一条线程。
// 云电脑上传（SIGLA-2204，规格 §3.5 / 稿 `web-bot-chat` 的 composer 上传）：附件键 → 上传进工作区；chip 在输入框上方，
// 安全提示在发送行下方；超限 / 失败在这里显示，真正上传由壳传入的 `onUploadFile` 做。
import { useState, type ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle, ArrowUp, Paperclip, Square, X } from "lucide-react";

import { safeBN, withThousands } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Textarea } from "@sigla/uikit/ui/textarea";

/** 输入框里的上传附件（还没发出）：`path` 为空 = 尚未上传成功 / 被拒。 */
export interface ComposerUpload {
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly path: string | null;
  readonly state: "uploading" | "ready" | "too_large" | "failed";
}

const KB = 1024;

function uploadSize(bytes: number): string {
  const size = safeBN(bytes);
  if (bytes < KB) return `${withThousands(size.toFixed())} B`;
  if (bytes < KB * KB) return `${withThousands(size.div(KB).decimalPlaces(0).toFixed())} KB`;
  return `${withThousands(
    size
      .div(KB * KB)
      .decimalPlaces(1)
      .toFixed(),
  )} MB`;
}

export function Composer({
  name,
  busy,
  ready,
  lockedPlaceholder = null,
  initialDraft = "",
  draft: controlledDraft,
  chips,
  editor,
  upload = null,
  leading,
  notice,
  onSend,
  onStop,
  onTyping,
  onDraftChange,
  onPickUpload,
  onRemoveUpload,
  allowEmptySend = false,
}: {
  name: string;
  busy: boolean;
  /** 连接器已挂上且 WS 开着；没连上时照常可打字，只把发送置灰。 */
  ready: boolean;
  /** 非 null = 输入框锁住、占位换成这句（托管额度耗尽，ADR-0239 §9）。 */
  lockedPlaceholder?: string | null;
  /** 首页带过来的起手文本（预填，不自动发送）。 */
  initialDraft?: string;
  /**
   * 受控草稿（群提及选人要改写正文，SIGLA-2293）：传了就以它为准，改动经 `onDraftChange` 回给调用方；
   * 不传 = 输入框自己管草稿（Bot / 私信）。
   */
  draft?: string;
  /** 输入框上方的上下文 chip 行（交易页 Bot tab）。 */
  chips?: ReactNode;
  /** 替换文本框（技能芯片嵌在文字流里）。`draft` 仍是发出去的纯文本。 */
  editor?: ReactNode;
  /** 云电脑上传附件；null = 没有附件。传 `onPickUpload` 才显示附件键。 */
  upload?: ComposerUpload | null;
  /** 输入栏左下角的前置动作（私信「Add photos」，SIGLA-2149）。 */
  leading?: ReactNode;
  /** 正文下方的提示行（私信密钥拦截 / 图片错误，SIGLA-2149）。 */
  notice?: ReactNode;
  /** 返回是否真的发出（在途 / 空文本不发）。 */
  onSend: (text: string) => boolean;
  onStop: () => void;
  /** 草稿变化（私信正在输入用；Bot 不接）。true = 正在输入。 */
  onTyping?: (active: boolean) => void;
  /** 草稿全文变化（私信密钥提示用；发送成功清空时也会回调一次空串）。 */
  onDraftChange?: (text: string) => void;
  /** 选了文件（云电脑上传）：校验与上传由壳做。 */
  onPickUpload?: (file: File) => void;
  onRemoveUpload?: () => void;
  /** 允许空正文发送（私信纯图片消息，SIGLA-2144）：发送键只看 `ready`，不看草稿。 */
  allowEmptySend?: boolean;
}) {
  const { t, i18n } = useLingui();
  const [localDraft, setDraft] = useState(initialDraft);
  const draft = controlledDraft ?? localDraft;
  const messageLabel = i18n._(msg({ message: `Message ${ph({ name })}` }));
  const locked = lockedPlaceholder !== null;
  const rejected = upload?.state === "too_large" || upload?.state === "failed";

  const send = () => {
    if (locked) return;
    if (!allowEmptySend && draft.trim() === "") return;
    if (onSend(draft.trim())) {
      setDraft("");
      onDraftChange?.("");
      onTyping?.(false);
    }
  };

  return (
    <div className="bg-fill-2 ring-input-well-edge rounded-surface flex flex-col gap-2 p-3 ring-1">
      {chips}
      {upload !== null && (
        <div className="flex flex-col gap-1.5">
          <span
            data-testid="bot-composer-upload-chip"
            className={
              rejected
                ? "ring-short text-short rounded-control bg-fill-2 text-label flex h-8 w-fit max-w-full items-center gap-2 pr-1 pl-2.5 ring-1"
                : "bg-fill-2 rounded-control text-label flex h-8 w-fit max-w-full items-center gap-2 pr-1 pl-2.5"
            }
          >
            <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
            <span
              className="text-foreground min-w-0 truncate font-medium"
              data-testid="bot-composer-upload-name"
            >
              {upload.fileName}
            </span>
            <span className="text-muted-foreground shrink-0" data-testid="bot-composer-upload-size">
              {upload.state === "uploading" ? t`Uploading…` : uploadSize(upload.sizeBytes)}
            </span>
            {onRemoveUpload !== undefined && (
              <Button
                type="button"
                variant="ghost"
                size="small"
                iconOnly
                aria-label={i18n._(msg({ message: `Remove ${ph({ name: upload.fileName })}` }))}
                data-testid="bot-composer-upload-remove"
                className="text-muted-foreground hover:bg-fill hover:text-foreground size-5 shrink-0"
                onClick={onRemoveUpload}
              >
                <X className="size-2.5" aria-hidden="true" />
              </Button>
            )}
          </span>
          {upload.state === "too_large" && (
            <span
              role="alert"
              className="text-short text-label"
              data-testid="bot-composer-upload-error"
            >
              {t`Too large to upload. Files can be up to 25 MB.`}
            </span>
          )}
          {upload.state === "failed" && (
            <span
              role="alert"
              className="text-destructive text-label"
              data-testid="bot-composer-upload-error"
            >
              {t`Upload failed. Try again.`}
            </span>
          )}
        </div>
      )}
      {editor ?? (
        <Textarea
          value={draft}
          rows={1}
          aria-label={messageLabel}
          placeholder={lockedPlaceholder ?? messageLabel}
          disabled={locked}
          data-testid="bot-composer"
          className="text-body-lg max-h-40 min-h-6 resize-none border-0 bg-transparent p-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            onDraftChange?.(next);
            onTyping?.(next.trim() !== "");
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send();
          }}
        />
      )}
      {notice}
      <div className="flex items-center gap-1.5">
        {onPickUpload !== undefined && (
          <label
            aria-label={t`Upload a file`}
            title={t`Upload a file to your computer`}
            data-testid="bot-composer-upload"
            className="text-muted-foreground hover:bg-fill hover:text-foreground rounded-control flex size-7 cursor-pointer items-center justify-center"
          >
            <Paperclip className="size-4" aria-hidden="true" />
            {/* uikit 没有文件选择原语；原生 file input 只作隐藏触发器，展示与交互都用 uikit。 */}
            {/* eslint-disable-next-line no-restricted-syntax -- 文件选择没有 uikit 原语 */}
            <input
              type="file"
              data-testid="bot-composer-upload-input"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                // 同一个文件再选一次也要触发 change
                event.target.value = "";
                if (file !== undefined) onPickUpload(file);
              }}
            />
          </label>
        )}
        {leading}
        <span className="text-muted-foreground text-label flex-1 leading-4">
          {t`↵ to send, ⇧↵ for a new line`}
        </span>
        {busy ? (
          <Button
            type="button"
            size="regular"
            iconOnly
            variant="secondary"
            radius="full"
            aria-label={t`Stop`}
            data-testid="bot-composer-stop"
            onClick={onStop}
          >
            <Square className="size-3.5 fill-current" />
          </Button>
        ) : (
          <Button
            type="button"
            size="regular"
            iconOnly
            variant="primary"
            radius="full"
            aria-label={t({ message: "Send", context: "chat-send" })}
            disabled={locked || !ready || (draft.trim() === "" && !allowEmptySend)}
            data-testid="bot-composer-send"
            onClick={send}
          >
            <ArrowUp />
          </Button>
        )}
      </div>
      {upload !== null && (
        <span
          className="text-muted-foreground text-caption flex items-center gap-1.5"
          data-testid="bot-composer-upload-notice"
        >
          <AlertTriangle className="text-warning size-3 shrink-0" aria-hidden="true" />
          {t`Your bot reads uploaded files, and they may show up in the chat. Don’t upload private keys or passwords.`}
        </span>
      )}
    </div>
  );
}
