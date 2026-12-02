import { isAppleKeyboard, shortcutChordLabel, TERMINAL_ENTRY, webKeyboardHost } from "@sigo/keymap";
import { useState } from "react";

import { Button, Kbd } from "../../ui/index.ts";
import { TerminalExitCalibration } from "../settings/terminal-exit-calibration.tsx";

interface KeyboardGuideProps {
  id: string;
  exitLabel: string | undefined;
  preferenceError: string | undefined;
  desktop: boolean;
  ready: boolean;
  visible: boolean;
  inputActive: boolean;
  hasPaneMenu: boolean;
  onEnter: () => void;
  onReturn: () => void;
}

const TAB_KEY = "Tab";
const { browser } = webKeyboardHost(navigator.userAgent);
const appleKeyboard = isAppleKeyboard(navigator.userAgent);
const paneMenuKey = shortcutChordLabel("Shift+Enter", appleKeyboard ? "macos" : "linux");
const SHIFT_TAB_KEY = shortcutChordLabel("Shift+Tab", appleKeyboard ? "macos" : "linux");
const safariAlternateTabKey = shortcutChordLabel("Alt+Tab", "macos");

export function TerminalKeyboardGuide({
  id,
  exitLabel,
  preferenceError,
  desktop,
  ready,
  visible,
  inputActive,
  hasPaneMenu,
  onEnter,
  onReturn,
}: KeyboardGuideProps) {
  const [calibrating, setCalibrating] = useState(false);
  // 后台保留的窗格不再拥有弹窗，撤销排队中的确认，回切也不重新打开。
  if (!visible && calibrating) setCalibrating(false);
  return (
    <>
      <div className="grid shrink-0 border-t border-line-hair p-2 text-body-sm text-fg-muted">
        {/* 提示换挡时保留同一高度，以免焦点切换改变可见网格和 PTY 尺寸。 */}
        <div
          className={`col-start-1 row-start-1 flex flex-wrap items-center gap-2 ${inputActive ? "invisible" : ""}`}
          inert={inputActive}
          aria-hidden={inputActive || undefined}
        >
          <p id={inputActive ? undefined : id} className="min-w-0 flex-1">
            {!exitLabel ? (
              (preferenceError ?? "进入前先试按退出快捷键。校准期间可以查看输出。")
            ) : (
              <>
                按 <Kbd>{TERMINAL_ENTRY}</Kbd> 输入。输入时按 <Kbd>{exitLabel}</Kbd> 返回输出区。
              </>
            )}
            {hasPaneMenu && (
              <>
                {!desktop && (
                  <>
                    在输出区按 <Kbd>{paneMenuKey}</Kbd> 可聚焦窗格菜单。
                  </>
                )}
                {!desktop && browser === "safari" ? (
                  <>
                    <Kbd>{TAB_KEY}</Kbd>
                    {appleKeyboard && (
                      <>
                        {" 与 "}
                        <Kbd>{safariAlternateTabKey}</Kbd>
                      </>
                    )}
                    的导航范围取决于浏览器设置。
                  </>
                ) : (
                  <>
                    按 <Kbd>{SHIFT_TAB_KEY}</Kbd> 可回到窗格标题栏。
                  </>
                )}
              </>
            )}
          </p>
          {exitLabel && (
            <Button
              type="button"
              variant="outline"
              size="small"
              disabled={!ready}
              onClick={onEnter}
            >
              进入终端输入
            </Button>
          )}
          {!desktop && (
            <Button
              type="button"
              variant={exitLabel ? "outline" : "accent"}
              size="small"
              onClick={() => setCalibrating(true)}
            >
              {exitLabel ? "重新校准退出键" : "校准退出键"}
            </Button>
          )}
        </div>
        {exitLabel && (
          <div
            className={`col-start-1 row-start-1 flex flex-wrap items-center gap-2 ${!inputActive ? "invisible" : ""}`}
            inert={!inputActive}
            aria-hidden={!inputActive || undefined}
          >
            <p id={inputActive ? id : undefined} className="min-w-0 flex-1">
              正在终端中输入。按 <Kbd>{exitLabel}</Kbd> 返回输出区。
            </p>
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
          </div>
        )}
      </div>
      {visible && calibrating && (
        <TerminalExitCalibration
          host="web"
          onClose={() => setCalibrating(false)}
          onReturn={onReturn}
        />
      )}
    </>
  );
}
