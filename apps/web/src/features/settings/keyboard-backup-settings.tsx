import {
  parseKeyboardPreferencesBackup,
  terminalExitLabel,
  type KeyboardPreferences,
} from "@sigo/keymap";
import { useId, useState } from "react";

import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../ui/index.ts";
import { downloadFile } from "../../ui/lib/csv.ts";
import {
  createKeyboardPreferencesBackup,
  keyboardPreferenceSaveError,
} from "./keyboard-backup-plan.ts";
import { KeyboardImportDialog } from "./keyboard-import-dialog.tsx";
import {
  canCoordinateKeyboardPreferences,
  readKeyboardPreferencesSnapshot,
  restoreKeyboardPreferences,
  useShortcutPreferenceStatus,
} from "./terminal-keyboard-preferences.ts";

const storageWarnings = {
  malformed: "已保存的键盘设置格式损坏，当前使用默认绑定。",
  version: "已保存的键盘设置版本不受支持，当前使用默认绑定。",
  scope: "已保存的键盘设置与当前平台或宿主不匹配，当前使用默认绑定。",
  size: "已保存的键盘设置超过大小限制，当前使用默认绑定。",
  unavailable: "无法读取本机键盘设置，当前使用默认绑定。",
};

export function KeyboardBackupSettings({ host }: { host: KeyboardPreferences["host"] }) {
  const title = useId();
  const status = useShortcutPreferenceStatus(host);
  const warning = status === "ready" || status === "missing" ? undefined : storageWarnings[status];
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  function exportBackup() {
    const { current, stored } = readKeyboardPreferencesSnapshot(host);
    if (stored.status === "unavailable" || stored.status === "invalid") {
      setFeedback({ text: "无法导出已保存的键盘配置。请先处理上方的读取错误。", error: true });
      return;
    }
    const backup = JSON.stringify(createKeyboardPreferencesBackup(current));
    if (parseKeyboardPreferencesBackup(backup).status !== "ready") {
      setFeedback({ text: "当前配置无法生成可导入的备份。", error: true });
      return;
    }
    downloadFile(
      backup,
      `sigo-keyboard-${host}-${current.platform}.json`,
      "application/json;charset=utf-8",
    );
    setFeedback({ text: "已发起键盘配置下载。" });
  }

  return (
    <Card>
      <CardContent>
        <section aria-labelledby={title} className="flex flex-col gap-3">
          <h2 id={title} className="m-0 text-body font-semibold">
            备份与恢复
          </h2>
          {warning && (
            <Alert variant="destructive">
              <AlertDescription>{warning}</AlertDescription>
            </Alert>
          )}
          {!canCoordinateKeyboardPreferences() && (
            <Alert>
              <AlertDescription>
                当前宿主无法协调多个窗口的保存。导入和恢复全部暂不可用。
                {host === "web"
                  ? "仍可导出配置、保存单项设置和校准退出键。"
                  : "仍可导出配置和保存单项设置。"}
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={exportBackup}>
              导出配置
            </Button>
            <KeyboardImportDialog
              host={host}
              onOpen={() => setFeedback(undefined)}
              onApplied={() => setFeedback({ text: "已应用导入的键盘配置。" })}
            />
            <KeyboardRestoreDialog
              host={host}
              onOpen={() => setFeedback(undefined)}
              onRestored={() => setFeedback({ text: "已恢复当前设备的键盘默认设置。" })}
            />
          </div>
          {feedback?.error ? (
            <Alert variant="destructive">
              <AlertDescription>{feedback.text}</AlertDescription>
            </Alert>
          ) : (
            <p role="status" className="m-0 text-body-sm text-fg-muted empty:hidden">
              {feedback?.text}
            </p>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

function KeyboardRestoreDialog({
  host,
  onOpen,
  onRestored,
}: {
  host: KeyboardPreferences["host"];
  onOpen: () => void;
  onRestored: () => void;
}) {
  const [snapshot, setSnapshot] = useState<ReturnType<typeof readKeyboardPreferencesSnapshot>>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const current = snapshot?.current;

  async function restore() {
    if (!snapshot || saving) return;
    setSaving(true);
    const result = await restoreKeyboardPreferences(snapshot);
    setSaving(false);
    if (result === "saved") {
      setSnapshot(undefined);
      onRestored();
    } else {
      setError(keyboardPreferenceSaveError[result]);
    }
  }

  return (
    <Dialog
      open={snapshot !== undefined}
      onOpenChange={(open) => {
        if (saving) return;
        setError(undefined);
        if (open) onOpen();
        setSnapshot(open ? readKeyboardPreferencesSnapshot(host) : undefined);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={!canCoordinateKeyboardPreferences()}>
          恢复全部默认
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>恢复全部默认</DialogTitle>
          <DialogDescription>
            恢复当前设备与宿主的默认快捷键，关闭选中即复制
            {current?.platform === "macos" && "，并恢复原生 Option 输入"}。
          </DialogDescription>
        </DialogHeader>
        {snapshot?.stored.status === "invalid" && (
          <p className="m-0 text-body-sm text-fg-muted">确认后将替换当前无法读取的配置。</p>
        )}
        <p className="m-0 text-body-sm text-fg-muted">
          {host === "desktop"
            ? "终端输入仍可通过 Shift+Escape 退出。"
            : current?.host === "web" && current.terminalExit
              ? `保留本机已校准的退出组合 ${terminalExitLabel(current.terminalExit)}。`
              : "在终端工具栏试按并保存退出组合后，即可进入终端输入。"}
        </p>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={saving}>
              取消
            </Button>
          </DialogClose>
          <Button type="button" loading={saving} onClick={() => void restore()}>
            确认恢复全部
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
