import {
  isShortcutId,
  MAXIMUM_KEYBOARD_BACKUP_BYTES,
  parseKeyboardPreferencesBackup,
  SHORTCUT_ACTIONS,
  shortcutTriggerLabel,
  type KeyboardPreferences,
  type KeyboardPreferencesBackup,
} from "@sigo/keymap";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Kbd,
} from "../../ui/index.ts";
import { isKeyboardLayoutPending } from "../workbench/keyboard-layout.ts";
import { bindingIssueLabel, sameShortcutEnvironment } from "../workbench/shortcut-configuration.ts";
import { readShortcutConfiguration, useShortcutConfiguration } from "../workbench/shortcuts.ts";
import {
  canIdentifyOptionSides,
  subscribeOptionSideCapability,
} from "../workbench/terminal-option-keys.ts";
import { inspectKeyboardBackup, keyboardPreferenceSaveError } from "./keyboard-backup-plan.ts";
import {
  applyKeyboardPreferencesBackup,
  canCoordinateKeyboardPreferences,
  readKeyboardPreferencesSnapshot,
} from "./terminal-keyboard-preferences.ts";

type Draft = {
  backup: KeyboardPreferencesBackup;
  excluded: ReadonlySet<string>;
  approved: ReadonlySet<string>;
};

const readError = {
  size: "文件超过 32 KiB。请选择较小的键盘配置。",
  version: "此文件的键盘配置版本不受支持，需要 v3 备份。",
  entries: "文件超过 64 条绑定。请减少条目后重试。",
  invalid: "文件格式不符合键盘备份要求，或包含重复动作。",
};

const issueLabels = {
  ...bindingIssueLabel,
  "unknown-action": "未知动作，已停用。",
  "unsupported-action": "当前宿主不支持此动作，已停用。",
};

const platformLabels = { macos: "macOS", windows: "Windows", linux: "Linux", other: "其他平台" };
const hostLabels = { web: "浏览器", desktop: "桌面应用" };
const optionLabels = {
  native: "两侧均原生",
  leftAlt: "仅左侧作为 Alt",
  rightAlt: "仅右侧作为 Alt",
  bothAlt: "两侧均作为 Alt",
};

export function KeyboardImportDialog({
  host,
  onOpen,
  onApplied,
}: {
  host: KeyboardPreferences["host"];
  onOpen: () => void;
  onApplied: () => void;
}) {
  const [snapshot, setSnapshot] = useState<ReturnType<typeof readKeyboardPreferencesSnapshot>>();
  const [draft, setDraft] = useState<Draft>();
  const [feedback, setFeedback] = useState<{
    error?: string;
    reading?: true;
    stale?: true;
    saving?: true;
  }>();
  const request = useRef(0);
  const dialogRoot = useRef<HTMLDivElement>(null);
  const fileInput = useId();
  const configuration = useShortcutConfiguration();
  const optionSidesAvailable = useSyncExternalStore(subscribeOptionSideCapability, () =>
    canIdentifyOptionSides(host),
  );
  const target = snapshot?.current;
  const preview =
    draft &&
    inspectKeyboardBackup(configuration, draft.backup, draft.excluded, draft.approved, {
      terminalExit: target?.host === "web" ? target.terminalExit : undefined,
      optionSidesAvailable,
    });

  useEffect(() => {
    return () => {
      request.current += 1;
    };
  }, []);

  function changeOpen(open: boolean) {
    request.current += 1;
    setDraft(undefined);
    setFeedback(undefined);
    if (open) onOpen();
    setSnapshot(open ? readKeyboardPreferencesSnapshot(host) : undefined);
  }

  async function readFile(file: File) {
    const generation = ++request.current;
    setDraft(undefined);
    if (file.size > MAXIMUM_KEYBOARD_BACKUP_BYTES) {
      setFeedback({ error: readError.size });
      return;
    }
    setFeedback({ reading: true });
    try {
      const raw = await file.text();
      if (generation !== request.current) return;
      const parsed = parseKeyboardPreferencesBackup(raw);
      if (parsed.status === "ready") {
        setFeedback(undefined);
        setDraft({ backup: parsed.value, excluded: new Set(), approved: new Set() });
      } else {
        setFeedback({ error: readError[parsed.status] });
      }
    } catch {
      if (generation === request.current)
        setFeedback({ error: "无法读取文件。请选择文件后重试。" });
    }
  }

  function changeChoice(action: string, field: "excluded" | "approved", checked: boolean) {
    setDraft((current) => {
      if (!current) return current;
      const selection = new Set(current[field]);
      if (checked) selection.add(action);
      else selection.delete(action);
      return { ...current, [field]: selection };
    });
  }

  async function apply() {
    if (!snapshot || !preview?.canApply || feedback?.saving) return;
    setFeedback({ saving: true });
    const result = await applyKeyboardPreferencesBackup(snapshot, preview.fields, () => {
      if (!dialogRoot.current?.isConnected) return false;
      const current = readShortcutConfiguration();
      return (
        !isKeyboardLayoutPending() &&
        sameShortcutEnvironment(configuration.environment, current.environment) &&
        current.supported.size === configuration.supported.size &&
        Array.from(current.supported).every((id) => configuration.supported.has(id)) &&
        canIdentifyOptionSides(host) === optionSidesAvailable
      );
    });
    if (!dialogRoot.current?.isConnected) return;
    if (result === "saved") {
      changeOpen(false);
      onApplied();
    } else {
      setFeedback({
        error: keyboardPreferenceSaveError[result],
        ...((result === "changed" || result === "preview-changed") && { stale: true }),
      });
    }
  }

  const option = preview?.fields.optionMode;
  return (
    <Dialog
      open={snapshot !== undefined}
      onOpenChange={(open) => {
        if (!feedback?.saving) changeOpen(open);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={!canCoordinateKeyboardPreferences()}>
          导入配置
        </Button>
      </DialogTrigger>
      <DialogContent
        ref={dialogRoot}
        size="lg"
        anchor="top"
        showCloseButton={false}
        className="max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)_auto]"
      >
        <DialogHeader>
          <DialogTitle>导入键盘配置</DialogTitle>
          <DialogDescription>
            确认后替换当前设备与宿主的自定义绑定，并写入适用的键盘偏好。
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
          <div className="flex flex-col gap-2">
            <label htmlFor={fileInput} className="text-body-sm font-medium">
              键盘配置文件
            </label>
            <Input
              id={fileInput}
              type="file"
              accept=".json,application/json"
              disabled={feedback?.saving}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void readFile(file);
              }}
            />
          </div>
          {feedback?.reading && (
            <p role="status" className="m-0 text-body-sm">
              正在读取配置…
            </p>
          )}
          {feedback?.error && (
            <Alert variant="destructive">
              <AlertDescription>{feedback.error}</AlertDescription>
            </Alert>
          )}
          {snapshot?.stored.status === "invalid" && (
            <Alert variant="destructive">
              <AlertDescription>应用前请先用「恢复全部默认」处理当前损坏的配置。</AlertDescription>
            </Alert>
          )}
          {snapshot?.stored.status === "unavailable" && (
            <Alert variant="destructive">
              <AlertDescription>
                无法读取本机设置。恢复存储访问后，请重新打开导入。
              </AlertDescription>
            </Alert>
          )}
          {target && draft && preview && (
            <section aria-label="导入预览" className="flex flex-col gap-2 text-body-sm">
              <p className="m-0">
                来源 {hostLabels[draft.backup.host]} · {platformLabels[draft.backup.platform]}
                {" → "}
                当前 {hostLabels[target.host]} · {platformLabels[target.platform]}
              </p>
              <p className="m-0">
                选中即复制将{preview.fields.autoCopy ? "开启" : "关闭"}。
                {target.host === "web" &&
                  (target.terminalExit
                    ? "保留本机退出校准。"
                    : "在终端工具栏试按并保存退出组合后，即可进入终端输入。")}
              </p>
              {option !== undefined ? (
                <p className="m-0">Option 将设为「{optionLabels[option]}」。</p>
              ) : preview.optionUnavailable ? (
                <p className="m-0">当前宿主尚未识别左右 Option。保留当前设置。</p>
              ) : (
                (target.platform === "macos" || draft.backup.optionMode !== undefined) && (
                  <p className="m-0">
                    {draft.backup.optionMode === undefined
                      ? "备份未指定 Option。保留当前设置。"
                      : "此 Option 设置不适用于当前迁移。保留当前设置。"}
                  </p>
                )
              )}
              {preview.rows.length > 0 ? (
                <ul className="m-0 list-none divide-y divide-line-hair p-0">
                  {preview.rows.map((row) => (
                    <ImportRow
                      key={row.entry.action}
                      row={row}
                      apple={configuration.environment.apple}
                      approved={draft.approved.has(row.entry.action)}
                      saving={feedback?.saving ?? false}
                      onChange={changeChoice}
                    />
                  ))}
                </ul>
              ) : (
                <p className="m-0 text-fg-muted">没有自定义绑定。应用后使用当前设备默认绑定。</p>
              )}
              {!preview.canApply && (
                <p role="status" className="m-0 text-fg-muted">
                  {preview.rows.every(({ excluded }) => excluded)
                    ? "没有可导入的动作。请选择另一份文件。"
                    : "解决冲突并确认程序输入后才能应用。"}
                </p>
              )}
            </section>
          )}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={feedback?.saving}>
              取消
            </Button>
          </DialogClose>
          <Button
            type="button"
            disabled={
              !preview?.canApply ||
              feedback?.stale ||
              snapshot?.stored.status === "invalid" ||
              snapshot?.stored.status === "unavailable"
            }
            loading={feedback?.saving ?? false}
            onClick={() => void apply()}
          >
            应用配置
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportRow({
  row,
  apple,
  approved,
  saving,
  onChange,
}: {
  row: ReturnType<typeof inspectKeyboardBackup>["rows"][number];
  apple: boolean | undefined;
  approved: boolean;
  saving: boolean;
  onChange: (action: string, field: "excluded" | "approved", checked: boolean) => void;
}) {
  const { entry, issue, excluded, conflicts } = row;
  const { action } = entry;
  const name = isShortcutId(action) ? SHORTCUT_ACTIONS[action][0] : action;
  const triggers =
    entry.kind === "bind"
      ? [entry.trigger, ...(entry.aliases ?? [])]
      : entry.kind === "terminal"
        ? entry.triggers
        : [];
  const labels = new Set(triggers.map((trigger) => shortcutTriggerLabel(trigger, apple ?? false)));
  return (
    <li className="flex flex-col gap-1 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{name}</span>
        <span className="text-fg-muted">{entry.scope === "terminal" ? "终端输入" : "工作台"}</span>
        {entry.kind === "disabled" && <span>禁用</span>}
        {entry.kind === "unbound" && <span>无键</span>}
        {entry.kind === "terminal" && <span>交给终端</span>}
        {entry.kind === "bind" && entry.keepDefault && <span>保留默认绑定</span>}
        {[...labels].map((label) => (
          <Kbd key={label}>{label}</Kbd>
        ))}
      </div>
      {issue && <p className="m-0 text-fg-muted">{issueLabels[issue]}</p>}
      {conflicts && (
        <p className="m-0 text-fg-muted">
          冲突动作 {conflicts.map((id) => SHORTCUT_ACTIONS[id][0]).join("、")}
        </p>
      )}
      {(!excluded || !issue) && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            disabled={saving}
            checked={!excluded}
            onChange={(event) => onChange(action, "excluded", !event.currentTarget.checked)}
          />
          导入{name}
        </label>
      )}
      {!excluded && (issue === "confirm-program-input" || approved) && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            disabled={saving}
            checked={approved}
            onChange={(event) => onChange(action, "approved", event.currentTarget.checked)}
          />
          确认{name}可覆盖程序输入
        </label>
      )}
    </li>
  );
}
