// 统一输入框的文字层（ADR-0365 §9，SIG-249）：渲染方式 A —— `TextInput` 内嵌带样式的 `<Text>` children。
// 结论来自 RN 原型（`prototype/rn-composer-entities` FINDINGS）：
//  * 高亮就是输入框自己的 attributed text，只有一套排版，没有叠加层的对齐故障面；
//  * 程序设置 `selection` 只在插入候选 / 整块删除后推一次，下一帧撤成 `undefined`（iOS 不回 `onSelectionChange`，
//    一直挂着会把光标钉死）；
//  * 回写之后会来一条过期的 `sel`：丢弃第一条与推入位置不符的事件，光标提示按文本长度 clamp；
//  * 实体内部编辑一律 degrade（`composerApplyText`），IME 组字期间不产生回写；组字期间也不发 entities（发送由外层按钮触发）。
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { Text, type TextInputInstance, type TextInputSelectionChangeEvent } from "react-native";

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

import { Input } from "../../ui";

export interface ComposerInputHandle {
  /** 把当前触发符处的查询串替换成候选；没有触发态 / 光标不折叠 → false。 */
  insert: (candidate: ComposerEntityCandidate) => boolean;
  focus: () => void;
}

export function ComposerInput({
  doc,
  onChangeDoc,
  onTriggerChange,
  placeholder,
  editable = true,
  accessibilityLabel,
  testID,
  ref,
}: {
  readonly doc: ComposerDoc;
  readonly onChangeDoc: (doc: ComposerDoc) => void;
  /** 触发态变化（光标 / 文本变了都会重算）；壳据此渲染 `TriggerPicker`。 */
  readonly onTriggerChange: (trigger: ComposerTrigger | null) => void;
  readonly placeholder: string;
  readonly editable?: boolean;
  readonly accessibilityLabel?: string;
  readonly testID: string;
  readonly ref?: Ref<ComposerInputHandle>;
}) {
  const inputRef = useRef<TextInputInstance>(null);
  const docRef = useRef(doc);
  const lastSelection = useRef<ComposerSelection>({ start: doc.text.length, end: doc.text.length });
  const pendingPush = useRef<ComposerSelection | null>(null);
  const triggerKeyRef = useRef("");
  const [forced, setForced] = useState<ComposerSelection | undefined>(undefined);

  // 事件处理器读最新 doc（effect 在提交后、事件前同步）。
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

  /** 一次性推光标：下一帧撤掉 selection prop，原生光标停在推过去的位置。 */
  const pushSelection = (selection: ComposerSelection) => {
    setForced(selection);
    lastSelection.current = selection;
    pendingPush.current = selection;
    requestAnimationFrame(() => setForced(undefined));
  };

  const onChangeText = (text: string) => {
    const hint = clampComposerCaret(lastSelection.current.start, docRef.current.text.length);
    const result = composerApplyText(docRef.current, text, hint);
    docRef.current = result.doc;
    onChangeDoc(result.doc);
    if (result.selection !== null) pushSelection(result.selection);
    else {
      lastSelection.current = {
        start: Math.min(lastSelection.current.start, result.doc.text.length),
        end: Math.min(lastSelection.current.end, result.doc.text.length),
      };
      notifyTrigger(result.doc, lastSelection.current);
    }
  };

  const onSelectionChange = (event: TextInputSelectionChangeEvent) => {
    const raw = event.nativeEvent.selection;
    // 回写后的第一条 sel 若和推入位置不符，是过期事件：丢掉，别让它当下一次 diff 的提示。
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
        pushSelection(result.selection);
        triggerKeyRef.current = "";
        onTriggerChange(null);
        return true;
      },
      focus: () => inputRef.current?.focus(),
    }),
    [onChangeDoc, onTriggerChange],
  );

  const segments: ReactNode[] = composerSegments(doc).map((segment, index) => (
    <Text
      key={`${String(index)}:${segment.entity?.kind ?? "text"}:${String(segment.entity?.start ?? 0)}`}
      className={
        segment.entity === null
          ? undefined
          : segment.entity.kind === "link"
            ? "text-primary underline"
            : "font-semibold text-primary"
      }
    >
      {segment.text}
    </Text>
  ));

  return (
    <Input
      inputRef={inputRef}
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? placeholder}
      placeholder={placeholder}
      editable={editable}
      multiline
      onSelectionChange={onSelectionChange}
      onChangeText={onChangeText}
      selection={forced}
      // 与 ChatComposer 的普通 Input 同一套字号 / 行高 / padding（16 / 21，py 6）。
      className="max-h-[128px] min-h-[36px] flex-1 py-[6px] font-normal text-title text-foreground"
    >
      {doc.text === "" ? undefined : segments}
    </Input>
  );
}
