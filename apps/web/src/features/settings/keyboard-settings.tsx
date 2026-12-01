import { isShortcutId, type ShortcutId } from "@sigo/keymap";
import { useId, useRef, useState } from "react";

import { Alert, AlertDescription, Button, Card, CardContent, Input, Kbd } from "../../ui/index.ts";
import { filterPaletteRows } from "../workbench/command-palette.ts";
import { useShortcutConfiguration } from "../workbench/shortcuts.ts";
import {
  useActionPresentation,
  type PresentedAction,
} from "../workbench/use-action-presentation.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { ClipboardSettings } from "./clipboard-settings.tsx";
import { OptionSettings } from "./option-settings.tsx";
import { ShortcutBindingEditor } from "./shortcut-binding-editor.tsx";
import { useShortcutPreferenceStatus } from "./terminal-keyboard-preferences.ts";

export function KeyboardSettings() {
  const { host } = useWorkbench();
  return (
    <div className="flex flex-col gap-4">
      <ClipboardSettings desktop={host} />
      <OptionSettings host={host ? "desktop" : "web"} />
      <KeyboardActionList desktop={host} />
    </div>
  );
}

function KeyboardActionList({ desktop }: { desktop: boolean }) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<ShortcutId>();
  const [feedback, setFeedback] = useState<string>();
  const actions = useActionPresentation();
  const status = useShortcutPreferenceStatus(desktop ? "desktop" : "web");
  const rows = filterPaletteRows(actions, query);

  return (
    <section aria-label="快捷键一览" className="flex flex-col gap-3">
      <label htmlFor="keyboard-action-search" className="text-body-sm font-medium">
        搜索动作、按键或作用域
      </label>
      <Input
        id="keyboard-action-search"
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setEditing(undefined);
        }}
      />
      {status === "invalid" && (
        <Alert variant="destructive">
          <AlertDescription>
            已保存的键盘设置已损坏或版本不受支持，当前使用默认绑定。
          </AlertDescription>
        </Alert>
      )}
      {status === "unavailable" && (
        <Alert variant="destructive">
          <AlertDescription>无法读取本机键盘设置，当前使用默认绑定。</AlertDescription>
        </Alert>
      )}
      {feedback && (
        <p role="status" className="m-0 text-body-sm text-fg-muted">
          {feedback}
        </p>
      )}
      {rows.length > 0 ? (
        <Card className="py-0">
          <CardContent className="px-4">
            <ul aria-label="应用动作" className="m-0 divide-y divide-line-hair p-0">
              {rows.map((action) => (
                <KeyboardActionRow
                  key={action.id}
                  action={action}
                  expanded={editing === action.id}
                  onEdit={(id) => {
                    setFeedback(undefined);
                    setEditing(editing === id ? undefined : id);
                  }}
                  onDone={(message) => {
                    setEditing(undefined);
                    setFeedback(message);
                  }}
                />
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : (
        <p role="status" className="m-0 text-body-sm text-fg-muted">
          没有找到匹配的动作
        </p>
      )}
      {!query.trim() && (
        <Card>
          <CardContent className="pt-3 text-body-sm">
            <h3 className="m-0 font-medium">由系统管理</h3>
            <p className="mb-0 text-fg-muted">
              {desktop
                ? "应用隐藏、退出、编辑与窗口菜单的系统角色由桌面宿主管理。"
                : "标签页、窗口、地址栏、打印及浏览器缩放由浏览器管理。"}
            </p>
          </CardContent>
        </Card>
      )}
    </section>
  );
}

function KeyboardActionRow({
  action,
  expanded,
  onEdit,
  onDone,
}: {
  action: PresentedAction;
  expanded: boolean;
  onEdit: (id: ShortcutId) => void;
  onDone: (message?: string) => void;
}) {
  const configuration = useShortcutConfiguration();
  const button = useRef<HTMLButtonElement>(null);
  const editorId = useId();
  const id = isShortcutId(action.id) ? action.id : undefined;
  const scopes = action.editableScopes;
  const editable = id !== undefined && scopes && scopes.length > 0;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 py-2.5 max-sm:grid-cols-1">
      <div>
        <span className="text-body font-medium">{action.label}</span>
        <p className="m-0 text-caption text-fg-muted">
          {action.scope} · {action.target}
        </p>
        <p className="m-0 text-body-sm text-fg-muted">
          {action.unavailable ? `当前不可用 · ${action.unavailable}` : action.condition}
        </p>
        {action.id === "leave-terminal-input" && (
          <p className="m-0 text-body-sm text-fg-muted">
            {configuration.environment.host === "desktop"
              ? "固定退出路径，由终端焦点规则保护。"
              : "替换退出键前，先在终端工具栏试按并保存新组合。"}
          </p>
        )}
      </div>
      <div className="flex max-w-55 flex-wrap items-start justify-end gap-1 max-sm:justify-start">
        {action.bindings.map((binding, index) => (
          <span key={binding} className="inline-flex items-center gap-1">
            {index > 0 && <span className="text-caption text-fg-muted">别名</span>}
            <Kbd>{binding}</Kbd>
          </span>
        ))}
        {action.mode && <span className="text-caption text-fg-muted">{action.mode}</span>}
        {(action.bindingStatus ?? (action.bindings.length === 0 ? "未绑定" : undefined)) && (
          <span className="text-body-sm text-fg-muted">{action.bindingStatus ?? "未绑定"}</span>
        )}
        {editable && (
          <Button
            ref={button}
            type="button"
            size="small"
            variant="outline"
            aria-label={`编辑${action.label}的快捷键`}
            aria-expanded={expanded}
            aria-controls={expanded ? editorId : undefined}
            onClick={() => onEdit(id)}
          >
            编辑
          </Button>
        )}
      </div>
      {editable && expanded && (
        <div className="col-span-full" id={editorId}>
          <ShortcutBindingEditor
            action={id}
            label={action.label}
            scopes={scopes}
            configuration={configuration}
            onDone={(message) => {
              button.current?.focus();
              onDone(message);
            }}
          />
        </div>
      )}
    </li>
  );
}
