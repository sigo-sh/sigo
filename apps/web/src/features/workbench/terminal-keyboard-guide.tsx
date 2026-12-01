import {
  matchesTerminalExit,
  TERMINAL_ENTRY,
  terminalExitLabel,
  WEB_TERMINAL_EXIT_CANDIDATES,
  type WebTerminalExit,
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
import { saveTerminalKeyboardCalibration } from "../settings/terminal-keyboard-preferences.ts";
import { consumeFocusKey } from "./shortcuts.ts";

interface KeyboardGuideProps {
  id: string;
  exitLabel: string | undefined;
  preferenceError: string | undefined;
  desktop: boolean;
  ready: boolean;
  inputActive: boolean;
  hasToolbar: boolean;
  onEnter: () => void;
  onReturn: () => void;
}

const TAB_KEY = "Tab";

export function TerminalKeyboardGuide({
  id,
  exitLabel,
  preferenceError,
  desktop,
  ready,
  inputActive,
  hasToolbar,
  onEnter,
  onReturn,
}: KeyboardGuideProps) {
  const [calibrating, setCalibrating] = useState(false);
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line-hair p-2 text-body-sm text-fg-muted">
        <p id={id} className="min-w-0 flex-1">
          {!exitLabel ? (
            (preferenceError ?? "进入前先试按退出快捷键。校准期间可以查看输出。")
          ) : inputActive ? (
            <>
              正在终端中输入。按 <Kbd>{exitLabel}</Kbd> 返回输出区。
            </>
          ) : (
            <>
              按 <Kbd>{TERMINAL_ENTRY}</Kbd> 输入。输入时按 <Kbd>{exitLabel}</Kbd> 返回输出区。
              {hasToolbar && (
                <>
                  按 <Kbd>{TAB_KEY}</Kbd> 可继续访问窗格工具栏。
                </>
              )}
            </>
          )}
        </p>
        {exitLabel && !inputActive && (
          <Button type="button" variant="outline" size="small" disabled={!ready} onClick={onEnter}>
            进入终端输入
          </Button>
        )}
        {!desktop && !inputActive && (
          <Button
            type="button"
            variant={exitLabel ? "outline" : "accent"}
            size="small"
            onClick={() => setCalibrating(true)}
          >
            {exitLabel ? "重新校准退出键" : "校准退出键"}
          </Button>
        )}
        {inputActive && (
          <Button
            type="button"
            variant="outline"
            size="small"
            onMouseDown={(event) => {
              // 主键按下先保留输入焦点，让 click 能完成返回动作。
              if (event.button === 0) event.preventDefault();
            }}
            onClick={onReturn}
          >
            返回输出区
          </Button>
        )}
      </div>
      {calibrating && <ExitCalibration onClose={() => setCalibrating(false)} onReturn={onReturn} />}
    </>
  );
}

function ExitCalibration({ onClose, onReturn }: { onClose: () => void; onReturn: () => void }) {
  const [attempt, setAttempt] = useState<{
    key: WebTerminalExit;
    phase: "waiting" | "missing" | "received" | "saving" | "storage-error";
  }>({
    key: WEB_TERMINAL_EXIT_CANDIDATES[0],
    phase: "waiting",
  });
  const capture = useRef<HTMLDivElement>(null);
  const { key, phase } = attempt;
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
    missing: "未收到组合。可能已由系统、浏览器或辅助技术处理。试按另一个组合，或返回输出区。",
    received: "已收到组合。确认浏览器、系统和辅助技术未执行其他操作后再保存。",
    saving: "正在保存退出快捷键。",
    "storage-error": "无法保存退出快捷键。检查浏览器站点存储权限后重试。",
  }[phase];

  async function save() {
    if (phase === "saving") return;
    setAttempt({ key, phase: "saving" });
    if (await saveTerminalKeyboardCalibration(key)) onClose();
    else setAttempt({ key, phase: "storage-error" });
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
            在下方区域试按退出组合。确认它可用后，才会启用终端键盘输入。
          </DialogDescription>
        </DialogHeader>
        <div
          ref={capture}
          role="region"
          aria-label="试按退出组合"
          tabIndex={0}
          className="grid min-h-13 place-items-center rounded-control border border-line bg-surface-card-dim focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
          onKeyDown={(event) => {
            if (
              phase === "saving" ||
              !event.nativeEvent.isTrusted ||
              !matchesTerminalExit(event, key) ||
              !consumeFocusKey(event.nativeEvent)
            )
              return;
            event.stopPropagation();
            setAttempt({ key, phase: "received" });
          }}
        >
          <Kbd>{terminalExitLabel(key)}</Kbd>
        </div>
        <p role="status" className="text-body-sm text-fg-muted">
          {status}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={phase === "saving"} onClick={onClose}>
            取消，继续查看
          </Button>
          {phase !== "waiting" && (
            <Button
              type="button"
              variant="outline"
              disabled={phase === "saving"}
              onClick={() => {
                setAttempt({
                  key:
                    key === WEB_TERMINAL_EXIT_CANDIDATES[0]
                      ? WEB_TERMINAL_EXIT_CANDIDATES[1]
                      : WEB_TERMINAL_EXIT_CANDIDATES[0],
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
