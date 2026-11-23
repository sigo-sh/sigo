// web 统一输入框的文字层（ADR-0365 §9，SIG-249）：原生 textarea + entities 区间维护（`@sigla/chat-kernel`）。
// 高亮用背后一层同版式的文字：正文透明、只把 entity 区间的底色画出来；输入框文字照常可见（IME 组字、选区放大镜都正常）。
// 光标只在「整块删除 / 插入候选」后一次性推到目标位置；回写后的第一条 select 事件与推入位置不符时丢掉。
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";

import {
  clampComposerCaret,
  composerApplyText,
  composerInsertEntity,
  composerSegments,
  composerTriggerAt,
  type ComposerDoc,
  type ComposerEntityCandidate,
  type ComposerSelection,
  type ComposerTrigger,
} from "@sigla/chat-kernel";
import { cn } from "@sigla/uikit";
import { Textarea } from "@sigla/uikit/ui/textarea";

export interface ComposerInputHandle {
  insert: (candidate: ComposerEntityCandidate) => boolean;
  focus: () => void;
}

export function ComposerInput({
  doc,
  onChangeDoc,
  onTriggerChange,
  onSubmit,
  placeholder,
  disabled = false,
  ariaLabel,
  testID,
  className,
  ref,
}: {
  readonly doc: ComposerDoc;
  readonly onChangeDoc: (doc: ComposerDoc) => void;
  readonly onTriggerChange: (trigger: ComposerTrigger | null) => void;
  readonly onSubmit?: () => void;
  readonly placeholder: string;
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
  readonly testID: string;
  readonly className?: string;
  readonly ref?: Ref<ComposerInputHandle>;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const docRef = useRef(doc);
  const lastSelection = useRef<ComposerSelection>({ start: doc.text.length, end: doc.text.length });
  const pendingPush = useRef<ComposerSelection | null>(null);
  const triggerKeyRef = useRef("");
  const [scrollTop, setScrollTop] = useState(0);
  // 事件处理器要读最新 doc（onChange / insert 之间不会隔一次渲染）；effect 在提交后、事件前同步。
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  const notifyTrigger = (next: ComposerDoc, selection: ComposerSelection) => {
    const trigger = composerTriggerAt(next, selection);
    const key = trigger === null ? "" : `${trigger.char}:${String(trigger.start)}:${trigger.query}`;
    if (key === triggerKeyRef.current) return;
    triggerKeyRef.current = key;
    onTriggerChange(trigger);
  };

  const setSelection = (selection: ComposerSelection) => {
    lastSelection.current = selection;
    pendingPush.current = selection;
    // React 先把新 value 提交进 DOM，下一帧再把光标推过去（一次性，不挂受控 selection）。
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (textarea === null) return;
      textarea.setSelectionRange(selection.start, selection.end);
      const length = docRef.current.text.length;
      lastSelection.current = {
        start: Math.min(selection.start, length),
        end: Math.min(selection.end, length),
      };
    });
  };

  useImperativeHandle(
    ref,
    () => ({
      insert: (candidate) => {
        const selection = lastSelection.current;
        const trigger = composerTriggerAt(docRef.current, selection);
        if (trigger === null || selection.start !== selection.end) return false;
        const result = composerInsertEntity(docRef.current, trigger, selection.start, candidate);
        docRef.current = result.doc;
        onChangeDoc(result.doc);
        triggerKeyRef.current = "";
        onTriggerChange(null);
        setSelection(result.selection);
        requestAnimationFrame(() => textareaRef.current?.focus());
        return true;
      },
      focus: () => textareaRef.current?.focus(),
    }),
    [onChangeDoc, onTriggerChange],
  );

  const readSelection = (): ComposerSelection => {
    const textarea = textareaRef.current;
    if (textarea === null) return lastSelection.current;
    return { start: textarea.selectionStart, end: textarea.selectionEnd };
  };

  const onChange = (text: string) => {
    const hint = clampComposerCaret(lastSelection.current.start, docRef.current.text.length);
    const result = composerApplyText(docRef.current, text, hint);
    docRef.current = result.doc;
    onChangeDoc(result.doc);
    if (result.selection !== null) setSelection(result.selection);
    else {
      const selection = readSelection();
      lastSelection.current = selection;
      notifyTrigger(result.doc, selection);
    }
  };

  const onSelect = () => {
    const raw = readSelection();
    const pushed = pendingPush.current;
    if (pushed !== null) {
      pendingPush.current = null;
      if (raw.start !== pushed.start || raw.end !== pushed.end) return;
    }
    const length = docRef.current.text.length;
    const selection = {
      start: Math.min(Math.max(raw.start, 0), length),
      end: Math.min(Math.max(raw.end, 0), length),
    };
    lastSelection.current = selection;
    notifyTrigger(docRef.current, selection);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onSubmit?.();
  };

  const segments: ReactNode[] = composerSegments(doc).map((segment, index) => (
    <span
      key={`${String(index)}:${segment.entity?.kind ?? "text"}:${String(segment.entity?.start ?? 0)}`}
      className={segment.entity === null ? undefined : "bg-primary/15 rounded-control"}
    >
      {segment.text}
    </span>
  ));

  return (
    <div className="relative min-h-6 min-w-16 flex-1">
      <div
        aria-hidden="true"
        data-testid={`${testID}-highlight`}
        className={cn(
          "text-body-lg pointer-events-none absolute inset-0 overflow-hidden break-words whitespace-pre-wrap text-transparent",
          className,
        )}
      >
        <div style={{ transform: `translateY(-${String(scrollTop)}px)` }}>{segments}</div>
      </div>
      <Textarea
        ref={textareaRef}
        rows={1}
        aria-label={ariaLabel ?? placeholder}
        placeholder={placeholder}
        disabled={disabled}
        data-testid={testID}
        value={doc.text}
        className={cn(
          "text-body-lg relative field-sizing-content max-h-40 min-h-6 w-full resize-none border-0 bg-transparent p-0 break-words whitespace-pre-wrap shadow-none outline-none focus-visible:ring-0 dark:bg-transparent",
          className,
        )}
        onChange={(event) => onChange(event.target.value)}
        onSelect={onSelect}
        onClick={onSelect}
        onKeyUp={onSelect}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
