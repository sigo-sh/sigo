import {
  DESKTOP_TERMINAL_EXIT,
  DESKTOP_TERMINAL_EXIT_CANDIDATES,
  matchesTerminalExit,
  SHORTCUT_ACTIONS,
  terminalExitLabel,
  WEB_TERMINAL_EXIT_CANDIDATES,
  type DesktopTerminalExit,
  type KeyboardPreferences,
  type ShortcutOverride,
} from "@sigo/keymap";
import { useEffect, useRef, useState } from "react";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Kbd,
} from "../../ui/index.ts";
import {
  consumeFocusKey,
  isComposingKey,
  readShortcutConfiguration,
  useShortcutConfiguration,
} from "../workbench/shortcuts.ts";
import {
  readTerminalExit,
  saveTerminalKeyboardCalibration,
} from "./terminal-keyboard-preferences.ts";

export function TerminalExitCalibration({
  host,
  onClose,
  onReturn,
}: {
  host: KeyboardPreferences["host"];
  onClose: () => void;
  onReturn: () => void;
}) {
  const desktop = host === "desktop";
  const candidates = desktop ? DESKTOP_TERMINAL_EXIT_CANDIDATES : WEB_TERMINAL_EXIT_CANDIDATES;
  const configuration = useShortcutConfiguration();
  const [initialExit] = useState(() => readTerminalExit(host));
  const [attempt, setAttempt] = useState<{
    key: DesktopTerminalExit;
    phase: "waiting" | "missing" | "received" | "saving" | "storage-error";
  }>({
    key: desktop
      ? (candidates.find((candidate) => candidate !== initialExit) ?? candidates[0])
      : candidates[0],
    phase: "waiting",
  });
  const capture = useRef<HTMLDivElement>(null);
  const { key, phase } = attempt;
  const conflicts = desktop ? findConflicts(configuration, configuration.overrides, key) : [];
  const [saveError, setSaveError] = useState<string>();
  useEffect(() => {
    if (phase !== "waiting") return;
    const timer = setTimeout(() => {
      setAttempt((current) =>
        current.key === key && current.phase === "waiting"
          ? { ...current, phase: "missing" }
          : current,
      );
    }, 8_000);
    return () => clearTimeout(timer);
  }, [key, phase]);
  const status = {
    waiting: "等待在此区域试按。",
    missing: desktop
      ? "未收到组合。可能已由系统或辅助技术处理。试按另一个组合，或取消校准。"
      : "未收到组合。可能已由系统、浏览器或辅助技术处理。试按另一个组合，或返回输出区。",
    received: desktop
      ? "已收到组合。确认系统和辅助技术未执行其他操作后再保存。"
      : "已收到组合。确认浏览器、系统和辅助技术未执行其他操作后再保存。",
    saving: "正在保存退出快捷键。",
    "storage-error": saveError ?? "无法保存退出快捷键。检查本机设置存储后重试。",
  }[phase];

  async function save() {
    if ((phase !== "received" && phase !== "storage-error") || conflicts.length > 0) return;
    setAttempt({ key, phase: "saving" });
    const saved = await saveTerminalKeyboardCalibration(key, host, (current) => {
      if (!capture.current?.isConnected) return false;
      const effective = current.terminalExit ?? (desktop ? DESKTOP_TERMINAL_EXIT : undefined);
      if (effective !== initialExit) {
        setSaveError("退出快捷键已在另一处修改。请关闭后重新校准。");
        return false;
      }
      if (desktop && findConflicts(readShortcutConfiguration(), current.bindings, key).length > 0) {
        setSaveError("此组合与现有终端绑定冲突。请更换组合或先处理绑定。");
        return false;
      }
      setSaveError(undefined);
      return true;
    });
    if (!capture.current?.isConnected) return;
    if (saved) onClose();
    else setAttempt({ key, phase: "storage-error" });
  }

  function receive(event: KeyboardEvent) {
    if (
      phase === "saving" ||
      event.target !== capture.current ||
      document.activeElement !== capture.current ||
      !event.isTrusted ||
      !matchesTerminalExit(event, key) ||
      !consumeFocusKey(event)
    )
      return false;
    setAttempt({ key, phase: "received" });
    return true;
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && phase !== "saving") onClose();
      }}
    >
      <DialogContent
        anchor="top"
        size="lg"
        showCloseButton={false}
        onEscapeKeyDown={(event) => {
          receive(event);
          if (phase === "saving" || isComposingKey(event) || (desktop && event.shiftKey))
            event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          capture.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturn();
        }}
      >
        <DialogHeader>
          <DialogTitle>校准退出快捷键</DialogTitle>
          <DialogDescription>
            {desktop
              ? "在下方区域试按退出组合。保存后，新组合将替换当前退出快捷键。"
              : "在下方区域试按退出组合。确认它可用后，才会启用终端键盘输入。"}
          </DialogDescription>
        </DialogHeader>
        <div
          ref={capture}
          role="region"
          aria-label="试按退出组合"
          tabIndex={0}
          className="grid min-h-13 place-items-center rounded-control border border-line bg-surface-card-dim focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
          onKeyDown={(event) => {
            if (receive(event.nativeEvent)) event.stopPropagation();
          }}
        >
          <Kbd>{terminalExitLabel(key)}</Kbd>
        </div>
        <p role="status" className="text-body-sm text-fg-muted">
          {conflicts.length > 0
            ? `此组合与${conflicts.join("、")}的终端绑定冲突。请更换组合或先处理绑定。`
            : status}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={phase === "saving"} onClick={onClose}>
            {desktop ? "取消" : "取消，继续查看"}
          </Button>
          {(desktop || phase !== "waiting") && (
            <Button
              type="button"
              variant="outline"
              disabled={phase === "saving"}
              onClick={() => {
                setAttempt({
                  key:
                    candidates[
                      (candidates.findIndex((candidate) => candidate === key) + 1) %
                        candidates.length
                    ] ?? candidates[0],
                  phase: "waiting",
                });
                capture.current?.focus();
              }}
            >
              试按另一个组合
            </Button>
          )}
          {(phase === "received" || phase === "saving" || phase === "storage-error") && (
            <Button
              type="button"
              variant="accent"
              disabled={conflicts.length > 0}
              loading={phase === "saving"}
              onClick={() => void save()}
            >
              保存退出快捷键
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function findConflicts(
  configuration: ReturnType<typeof readShortcutConfiguration>,
  bindings: readonly ShortcutOverride[],
  key: DesktopTerminalExit,
): string[] {
  return Array.from(configuration.resolveImport(bindings, key).issues).flatMap(([id, issue]) =>
    issue.reason === "terminal-exit-reserved" ? [`「${SHORTCUT_ACTIONS[id][0]}」`] : [],
  );
}
