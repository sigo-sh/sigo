/**
 * 挂单表 Size / Price 的 inline 改单格（perps 行专用）：值 + 铅笔 affordance，点铅笔原地变
 * uikit Input + Confirm。不可编辑的格子**不渲染任何图标**（不留点不动的假入口，SIGLA-195）。
 */
import { useEffect, useRef, type JSX, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Check, Pencil } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";

/** 编辑态：uikit Input + Confirm。Enter/Confirm 提交，Esc/blur 取消（PRD Q3）。 */
function InlineEditor({
  initial,
  pending,
  testId,
  accepts,
  onSubmit,
  onCancel,
}: {
  readonly initial: string;
  readonly pending: boolean;
  readonly testId: string;
  readonly accepts: ((raw: string) => boolean) | undefined;
  readonly onSubmit: (raw: string) => void;
  readonly onCancel: () => void;
}): JSX.Element {
  // 文本直接作为 Button content，确保 visible label 与 accessible name 同源。
  // 非受控 transient 编辑器：值只活在 DOM，提交时经 ref 读取——避免把 `initial` 灌进
  // useState 形成派生态（refetch 改了原值也不该覆盖用户正在输入的内容）。
  const inputRef = useRef<HTMLInputElement>(null);
  // 键入期接纳门：非法编辑回滚到上一个合法串（值只活在 DOM，这里只记回滚点）。
  const lastAcceptedRef = useRef(initial);
  // 进入编辑即聚焦并全选（PRD Q3「自动 focus 选中」）。用 ref+effect 而非 autoFocus
  // 属性（a11y lint 禁 autoFocus），对齐 SymbolFilterBar 既有范式。
  useEffect(() => {
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, []);
  const submit = (): void => onSubmit(inputRef.current?.value ?? "");
  return (
    <span className="inline-flex items-center gap-1">
      <Input
        ref={inputRef}
        size="sm"
        align="left"
        inputMode="decimal"
        disabled={pending}
        defaultValue={initial}
        onChange={(e) => {
          const input = e.currentTarget;
          if (accepts === undefined || accepts(input.value)) {
            lastAcceptedRef.current = input.value;
            return;
          }
          const caret =
            (input.selectionStart ?? 0) - (input.value.length - lastAcceptedRef.current.length);
          input.value = lastAcceptedRef.current;
          input.setSelectionRange(Math.max(0, caret), Math.max(0, caret));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
        onBlur={onCancel}
        className="h-6 w-24"
        data-testid={`${testId}-input`}
      />
      <Button
        variant="link"
        size="small"
        loading={pending}
        leftIcon={<Check />}
        // mousedown preventDefault：避免 input blur(→cancel) 抢在 Confirm click 之前。
        onMouseDown={(e) => e.preventDefault()}
        onClick={submit}
        data-testid={`${testId}-confirm`}
      >
        <Trans>Confirm</Trans>
      </Button>
    </span>
  );
}

/** 可编辑单元格：值 + 铅笔 affordance；编辑态切 InlineEditor。 */
export function EditableCell({
  value,
  editInitial,
  editable,
  editing,
  pending,
  testId,
  accepts,
  onEdit,
  onSubmit,
  onCancel,
}: {
  readonly value: ReactNode;
  readonly editInitial: string;
  readonly editable: boolean;
  readonly editing: boolean;
  readonly pending: boolean;
  readonly testId: string;
  /** 键入期接纳门（kernel `market.accepts*Input`）；缺省 = 不拦。非法编辑当场回滚。 */
  readonly accepts?: (raw: string) => boolean;
  readonly onEdit: () => void;
  readonly onSubmit: (raw: string) => void;
  readonly onCancel: () => void;
}): JSX.Element {
  const { t } = useLingui();
  if (editing) {
    return (
      <InlineEditor
        initial={editInitial}
        pending={pending}
        testId={testId}
        accepts={accepts}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      {value}
      {/* 不可编辑 → 零图标（官方同格无 svg），不留点不动的假入口。 */}
      {editable ? (
        <Button
          variant="link"
          size="small"
          iconOnly
          className="text-muted-foreground hover:text-foreground size-4"
          disabled={pending}
          onClick={onEdit}
          aria-label={t`Modify order`}
          data-testid={`${testId}-edit`}
        >
          <Pencil className="size-3" />
        </Button>
      ) : null}
    </span>
  );
}
