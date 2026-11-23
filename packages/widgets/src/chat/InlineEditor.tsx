// 原位编辑一条消息（ADR-0365 §8）：textarea + 取消 / 保存。来源相关的提示（密钥拦截等）经 `noticeOf` 注入，
// `blocked` 时保存置灰；保存结果由调用方给（成功 true 退出编辑态）。
// 编辑与发送共用输入框的 doc 形状（`ComposerDoc`，SIG-255）：正文 + entities，改字时区间随 `composerApplyText` 平移，
// 碰到实体内部才降级丢掉那一条——保存后 mention / cashtag 不丢、区间也对。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

import {
  clampComposerCaret,
  composerApplyText,
  type ComposerDoc,
  type ComposerSelection,
} from "@sigla/chat-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Textarea } from "@sigla/uikit/ui/textarea";

export function InlineEditor({
  initialDoc,
  mine,
  noticeOf,
  error,
  onCancel,
  onSave,
}: {
  readonly initialDoc: ComposerDoc;
  readonly mine: boolean;
  /** 草稿的来源提示（如密钥拦截）；`blocked` = 不允许保存。 */
  readonly noticeOf?: (
    draft: string,
  ) => { readonly node: ReactNode; readonly blocked: boolean } | null;
  /** 上一次保存失败的提示（来源挑好的文案）。 */
  readonly error?: ReactNode;
  readonly onCancel: () => void;
  /** 保存当前的正文与 entities（与 `send` 同一份草稿形状）。 */
  readonly onSave: (doc: ComposerDoc) => void;
}) {
  const { t } = useLingui();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [doc, setDoc] = useState(initialDoc);
  // 整块删除实体时 kernel 会改写正文并要求壳推一次光标：state 落地后再设，否则被受控回写覆盖。
  const pendingSelection = useRef<ComposerSelection | null>(null);
  const notice = noticeOf?.(doc.text) ?? null;
  // 进入编辑态时把焦点放进输入框（DOM 操作归 effect，不用 autoFocus）。
  useEffect(() => {
    ref.current?.focus();
  }, []);
  useEffect(() => {
    const selection = pendingSelection.current;
    if (selection === null || ref.current === null) return;
    pendingSelection.current = null;
    ref.current.setSelectionRange(selection.start, selection.end);
  }, [doc]);
  return (
    <div className={cn("flex flex-col gap-2", mine ? "items-end" : "items-start")}>
      <Textarea
        ref={ref}
        data-testid="chat-message-edit"
        aria-label={t`Edit message`}
        value={doc.text}
        onChange={(event) => {
          const hint = clampComposerCaret(event.target.selectionStart, doc.text.length);
          const result = composerApplyText(doc, event.target.value, hint);
          pendingSelection.current = result.selection;
          setDoc(result.doc);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
        className="max-w-[80%]"
      />
      {notice?.node}
      {error}
      <div className="flex gap-2">
        <Button
          type="button"
          size="small"
          variant="outline"
          data-testid="chat-message-edit-cancel"
          onClick={onCancel}
        >
          {t`Cancel`}
        </Button>
        <Button
          type="button"
          size="small"
          variant="primary"
          data-testid="chat-message-edit-save"
          disabled={doc.text.trim() === "" || notice?.blocked === true}
          onClick={() => onSave(doc)}
        >
          {t`Save`}
        </Button>
      </div>
    </div>
  );
}
