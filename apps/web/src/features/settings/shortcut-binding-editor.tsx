import {
  captureShortcutTrigger,
  shortcutBindingScopes,
  shortcutTriggerLabel,
  SHORTCUT_ACTIONS,
  type BindingScope,
  type ShortcutId,
  type ShortcutObservation,
  type ShortcutOverride,
  type ShortcutTrigger,
} from "@sigo/keymap";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import {
  Button,
  Card,
  CardContent,
  Kbd,
  NativeSelect,
  NativeSelectOption,
} from "../../ui/index.ts";
import { isKeyboardLayoutPending } from "../workbench/keyboard-layout.ts";
import {
  bindingIssueLabel,
  sameShortcutEnvironment,
  type ShortcutConfiguration,
} from "../workbench/shortcut-configuration.ts";
import { isComposingKey, readShortcutConfiguration } from "../workbench/shortcuts.ts";
import {
  inspectShortcutEdit,
  inspectShortcutOverrides,
  replaceOverrides,
} from "./shortcut-edit-plan.ts";
import { saveShortcutOverrides } from "./terminal-keyboard-preferences.ts";
import { isDesktopMacBrowser, webShortcutImpacts } from "./web-shortcut-impact.ts";

type Draft = {
  use: "primary" | "alias";
  mode: "character" | "physical";
  scope: BindingScope;
  recording: boolean;
  trigger: ShortcutTrigger | undefined;
  observation?: ShortcutObservation | undefined;
  confirmProgram: boolean;
  confirmConflict?:
    | {
        overrides: readonly ShortcutOverride[];
        actions: string;
      }
    | undefined;
  terminal?: boolean | undefined;
  message?: string | undefined;
};

const saveError = {
  changed: "键盘设置已在另一处修改。请核对当前绑定后重试。",
  invalid: "已保存的键盘设置已损坏或版本不受支持，无法保存。",
  "preview-changed": "编辑状态已改变。请重新打开后再核对组合。",
  unavailable: "无法写入本机设置。请确认存储可用后重试。",
  uncoordinated: "当前宿主无法协调多个窗口的保存。当前设置已保留。",
};

export function ShortcutBindingEditor({
  action,
  label,
  scopes,
  configuration,
  onDone,
}: {
  action: ShortcutId;
  label: string;
  scopes: readonly BindingScope[];
  configuration: ShortcutConfiguration;
  onDone: (message?: string, restoreFocus?: boolean) => void;
}) {
  const existing = configuration.overrides.find((entry) => entry.action === action);
  const [draft, setDraft] = useState<Draft>({
    use: "primary",
    mode:
      existing?.kind === "bind" && existing.trigger.kind === "physical" ? "physical" : "character",
    scope: existing?.scope ?? scopes[0] ?? "terminal",
    recording: false,
    trigger: undefined,
    confirmProgram: false,
  });
  const [saving, setSaving] = useState(false);
  const editorRoot = useRef<HTMLElement>(null);
  const helpId = useId();
  const scopeId = useId();
  const useIdForRecording = useId();
  const { apple } = configuration.environment;
  const canAddAlias =
    existing?.kind === "bind"
      ? (existing.aliases?.length ?? 0) < 4
      : configuration.effective.bindings.some(
          (binding) => binding.action === action && binding.origin === "default",
        );
  const addingAlias = draft.use === "alias" && canAddAlias;
  const sameUserScope = addingAlias && existing?.kind === "bind";
  const scope = draft.terminal ? "terminal" : sameUserScope ? existing.scope : draft.scope;
  const binding: Extract<ShortcutOverride, { kind: "bind" }> | undefined =
    draft.trigger &&
    (addingAlias && existing?.kind === "bind"
      ? {
          ...existing,
          aliases: [...(existing.aliases ?? []), draft.trigger],
          allowProgramInput: draft.confirmProgram,
        }
      : {
          action,
          scope,
          kind: "bind",
          trigger: draft.trigger,
          allowProgramInput: draft.confirmProgram,
          ...(addingAlias && { keepDefault: true }),
        });
  const entries = configuration.overrides;
  function terminalOverride(): Extract<ShortcutOverride, { kind: "terminal" }> {
    const triggers =
      existing?.kind === "bind"
        ? [existing.trigger, ...(existing.aliases ?? [])]
        : existing?.kind === "terminal"
          ? existing.triggers
          : configuration.effective.bindings
              .filter((entry) => entry.action === action)
              .map(({ trigger }) => trigger);
    return { action, scope: "terminal", kind: "terminal", triggers };
  }
  const terminal = draft.terminal ? terminalOverride() : undefined;
  const proposal = terminal ?? binding;
  const unconfirmed =
    binding && !draft.terminal
      ? inspectShortcutEdit(
          configuration,
          action,
          [{ ...binding, allowProgramInput: false }],
          draft.observation,
        )
      : undefined;
  const programConfirmation = unconfirmed?.issue === "confirm-program-input";
  const preview = terminal
    ? inspectShortcutEdit(configuration, action, [terminal], draft.observation)
    : binding && programConfirmation
      ? inspectShortcutEdit(
          configuration,
          action,
          [{ ...binding, allowProgramInput: true }],
          draft.observation,
        )
      : unconfirmed;
  const message = programConfirmation
    ? bindingIssueLabel["confirm-program-input"]
    : preview?.issue
      ? bindingIssueLabel[preview.issue]
      : undefined;
  const conflicts = preview?.conflicts ?? [];
  const duplicate = preview?.duplicate ?? false;
  const conflictActions = conflicts.join(",");
  const confirmed =
    draft.confirmConflict?.overrides === entries &&
    draft.confirmConflict.actions === conflictActions;
  const canSave =
    proposal &&
    (!programConfirmation || draft.confirmProgram) &&
    !duplicate &&
    !preview?.issue &&
    (conflicts.length === 0 || confirmed);

  function resetDraft(change: Partial<Draft>) {
    setDraft((current) => ({
      ...current,
      confirmProgram: false,
      confirmConflict: undefined,
      terminal: undefined,
      message: undefined,
      ...(Object.hasOwn(change, "trigger") && { observation: undefined }),
      ...change,
    }));
  }

  function recordKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (!draft.recording || event.repeat || event.key === "Tab") return;
    if (isComposingKey(event.nativeEvent) || event.getModifierState("AltGraph")) return;
    if (
      event.key === "Escape" &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      resetDraft({ recording: false, message: "已取消录制。" });
      return;
    }
    if (!event.nativeEvent.isTrusted || !event.cancelable) return;
    const trigger = captureShortcutTrigger(draft.mode, event.nativeEvent);
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    const { key, code, metaKey, ctrlKey, altKey, shiftKey } = event;
    resetDraft({
      trigger,
      recording: false,
      observation: {
        action,
        layout: configuration.environment.layout,
        press: { key, code, metaKey, ctrlKey, altKey, shiftKey },
      },
    });
  }

  async function save(
    next: ShortcutOverride[],
    message: string,
    observation?: ShortcutObservation,
  ) {
    if (saving) return;
    const checked = inspectShortcutOverrides(configuration, action, next, observation);
    const issue =
      checked.issue ?? (checked.duplicate || checked.conflicts.length ? "conflict" : undefined);
    if (issue) {
      const feedback = checked.conflicts.length
        ? `与${checked.conflicts.map((id) => `「${SHORTCUT_ACTIONS[id][0]}」`).join("、")}的绑定冲突。当前设置已保留。`
        : bindingIssueLabel[issue];
      setDraft((current) => ({ ...current, message: feedback }));
      return;
    }
    setSaving(true);
    const result = await saveShortcutOverrides(
      configuration.environment.host,
      entries,
      checked.updated,
      () =>
        editorRoot.current?.isConnected === true &&
        !isKeyboardLayoutPending() &&
        sameShortcutEnvironment(configuration.environment, readShortcutConfiguration().environment),
    );
    if (!editorRoot.current?.isConnected) return;
    setSaving(false);
    if (result === "saved") onDone(message, editorRoot.current.contains(document.activeElement));
    else setDraft((current) => ({ ...current, message: saveError[result] }));
  }

  function saveBinding() {
    if (!proposal || !canSave) return;
    const displaced: ShortcutOverride[] = conflicts.map((id) => ({
      action: id,
      kind: "unbound",
      scope:
        entries.find((entry) => entry.action === id)?.scope ??
        shortcutBindingScopes(id, configuration.environment)[0] ??
        draft.scope,
    }));
    void save(
      replaceOverrides(entries, [proposal, ...displaced]),
      proposal.kind === "terminal" ? "该组合已交给终端。" : "已保存绑定。",
      draft.observation,
    );
  }

  function clear(kind: "unbound" | "disabled" | "terminal") {
    if (saving) return;
    const fields = { action, scope: draft.scope };
    if (kind === "terminal") {
      const terminalBinding = terminalOverride();
      const plan = inspectShortcutEdit(configuration, action, [terminalBinding]);
      if (plan.conflicts.length > 0) {
        resetDraft({ terminal: true, trigger: undefined, recording: false });
      } else {
        void save(
          replaceOverrides(entries, [terminalBinding]),
          "该组合已交给终端。",
          draft.observation,
        );
      }
      return;
    }
    void save(
      replaceOverrides(entries, [{ ...fields, kind }]),
      kind === "unbound" ? "已移除绑定。" : "已禁用快捷键。",
      draft.observation,
    );
  }

  return (
    <Card className="py-0">
      <CardContent className="p-3">
        <section
          ref={editorRoot}
          aria-label={`编辑${label}的快捷键`}
          aria-busy={saving}
          className="flex flex-col gap-3"
        >
          {configuration.environment.host === "web" && (
            <p className="m-0 text-body-sm text-fg-muted">
              终端输入作用域中，可执行的绑定可能覆盖浏览器允许取消的操作：
              {webShortcutImpacts(
                configuration.environment,
                isDesktopMacBrowser(
                  configuration.environment,
                  navigator.platform,
                  navigator.maxTouchPoints,
                ),
              ).map(({ chord, browserAction }) => `${chord} 可能覆盖${browserAction}；`)}
              焦点离开终端后恢复浏览器行为。标签页、窗口、地址栏、缩放、开发工具、打印及系统保留组合仍由宿主管理。
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {canAddAlias && (
              <div className="flex flex-col gap-1">
                <label htmlFor={useIdForRecording} className="text-body-sm font-medium">
                  录制用途
                </label>
                <NativeSelect
                  id={useIdForRecording}
                  value={draft.use}
                  onChange={(event) => {
                    resetDraft({
                      use: event.target.value === "alias" ? "alias" : "primary",
                      trigger: undefined,
                      recording: false,
                    });
                  }}
                >
                  <NativeSelectOption value="primary">替换主绑定</NativeSelectOption>
                  <NativeSelectOption value="alias">添加别名</NativeSelectOption>
                </NativeSelect>
              </div>
            )}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1 text-body-sm font-medium">录制模式</legend>
              <div className="flex flex-wrap gap-3 text-body-sm">
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    name={helpId}
                    checked={draft.mode === "character"}
                    onChange={() =>
                      resetDraft({ mode: "character", trigger: undefined, recording: false })
                    }
                  />
                  字符
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    name={helpId}
                    checked={draft.mode === "physical"}
                    onChange={() =>
                      resetDraft({ mode: "physical", trigger: undefined, recording: false })
                    }
                  />
                  物理位置
                </label>
              </div>
            </fieldset>
            <div className="flex flex-col gap-1">
              <label htmlFor={scopeId} className="text-body-sm font-medium">
                作用域
              </label>
              <NativeSelect
                id={scopeId}
                value={scope}
                disabled={sameUserScope || draft.terminal}
                onChange={(event) => {
                  resetDraft({
                    scope: event.target.value === "workbench" ? "workbench" : "terminal",
                  });
                }}
              >
                {scopes.map((scope) => (
                  <NativeSelectOption key={scope} value={scope}>
                    {scope === "workbench" ? "工作台" : "终端输入"}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </div>
          <p id={helpId} className="m-0 text-body-sm text-fg-muted">
            录制一个组合。Tab 移出录制区，Escape 取消录制。
          </p>
          <Button
            type="button"
            variant="outline"
            aria-describedby={helpId}
            aria-pressed={draft.recording}
            data-shortcut-recorder={draft.recording ? "" : undefined}
            onClick={() => resetDraft({ recording: !draft.recording, trigger: undefined })}
            onKeyDown={recordKey}
            onBlur={() =>
              setDraft((current) =>
                current.recording ? { ...current, recording: false } : current,
              )
            }
          >
            录制组合
          </Button>
          <p role="status" className="m-0 text-body-sm text-fg-muted">
            {saving
              ? "正在保存键盘设置。"
              : (draft.message ??
                (draft.recording
                  ? "等待在录制区按一个组合。"
                  : draft.trigger && (
                      <>
                        已录制{draft.mode === "character" ? "字符" : "物理位置"}{" "}
                        <Kbd>{shortcutTriggerLabel(draft.trigger, apple)}</Kbd>。
                      </>
                    )))}
          </p>
          {message && (
            <p className="m-0 text-body-sm" role="status">
              {message}
            </p>
          )}
          {programConfirmation && (
            <label className="flex items-center gap-2 text-body-sm">
              <input
                type="checkbox"
                checked={draft.confirmProgram}
                onChange={(event) => setDraft({ ...draft, confirmProgram: event.target.checked })}
              />
              我确认覆盖程序输入
            </label>
          )}
          {duplicate && (
            <p className="m-0 text-body-sm" role="status">
              此组合与该动作已有的键重叠。
            </p>
          )}
          {!duplicate && conflicts.length > 0 && (
            <div className="flex flex-col gap-2 rounded-control bg-fill-segment p-2.5 text-body-sm">
              <p className="m-0" role="status">
                此键与{conflicts.map((id) => `「${SHORTCUT_ACTIONS[id][0]}」`).join("、")}
                的作用域重叠。替换后该动作无键。
              </p>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      confirmConflict: event.target.checked
                        ? { overrides: entries, actions: conflictActions }
                        : undefined,
                    })
                  }
                />
                解除冲突动作的绑定
              </label>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {existing && (
              <Button
                type="button"
                variant="ghost"
                aria-disabled={saving}
                onClick={() =>
                  void save(
                    entries.filter((entry) => entry.action !== action),
                    "已恢复此动作默认绑定。",
                  )
                }
              >
                恢复此动作默认
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              aria-disabled={saving}
              onClick={() => clear("unbound")}
            >
              移除绑定
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-disabled={saving}
              onClick={() => clear("disabled")}
            >
              禁用快捷键
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-disabled={saving}
              onClick={() => clear("terminal")}
            >
              交给终端
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={() => onDone()}>
              取消
            </Button>
            <Button
              type="button"
              disabled={!canSave && !saving}
              aria-disabled={saving}
              onClick={saveBinding}
            >
              {draft.terminal ? "确认交给终端" : "保存绑定"}
            </Button>
          </div>
        </section>
      </CardContent>
    </Card>
  );
}
