import type { TerminalSearchState } from "@sigo/terminal-view";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";

import { Button, Input } from "../../ui/index.ts";
import { consumeFocusKey, isApple, runShortcut } from "./shortcuts.ts";

/** 搜索词上限（字符）：本地终端引擎逐屏扫描，过长的搜索词没有意义。 */
const MAX_TERMINAL_SEARCH_QUERY = 1024;

interface SearchBarProps {
  readonly query: string;
  readonly available: boolean;
  readonly caseSensitive: boolean;
  readonly canStep: boolean;
  readonly result: TerminalSearchState | undefined;
  readonly close: () => void;
  readonly changeCase: () => void;
  readonly search: (query: string) => void;
  readonly setQuery: (query: string) => void;
  readonly step: (direction: 1 | -1) => void;
  readonly retryPage: () => void;
}

function statusText(available: boolean, result?: TerminalSearchState): string {
  if (!available || result?.status === "unavailable") return "当前终端暂不支持搜索。";
  if (!result || result.status === "idle") return "搜索当前终端的屏幕与已加载历史";
  if (result.waitingForScreen) return "正在等待终端画面更新…";
  if (result.status === "loading") return "正在搜索…";
  if (result.status === "error") return "搜索失败，请重试。";
  if (result.status === "refresh-error") return "终端画面仍在变化，请重试搜索。";
  if (result.total === 0) return result.refreshed ? "终端输出已变化。没有匹配" : "没有匹配";
  const { range, index, total } = result;
  const reset = result.refreshed ? "终端输出已变化，已从第 1 项重新开始。" : "";
  const current = index === null ? reset : `${reset}第 ${index + 1} 项，`;
  const returned = range.end - range.start;
  if (result.targetIndex !== undefined && index !== null) {
    const position = `当前第 ${index + 1} 项，共 ${total} 项。`;
    if (result.status === "page-loading")
      return `正在加载第 ${result.targetIndex + 1} 项…${position}`;
    if (result.status === "page-error")
      return `第 ${result.targetIndex + 1} 项加载失败。${position}`;
  }
  if (result.paged && returned < total)
    return `${current}共 ${total} 项，当前页已加载 ${returned} 项。`;
  return returned < total
    ? `${current}可遍历 ${returned} 项，共 ${total} 项，结果已截断。`
    : `${current}共 ${total} 项`;
}

export function TerminalSearchBar({
  query,
  available,
  caseSensitive,
  canStep,
  result,
  close,
  changeCase,
  search,
  setQuery,
  step,
  retryPage,
}: SearchBarProps) {
  const input = useRef<HTMLInputElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const statusId = useId();
  const pageFailed = result?.status === "page-error";
  const searchFailed = result?.status === "error" || result?.status === "refresh-error";
  useLayoutEffect(() => {
    const target = input.current?.readOnly ? closeButton.current : input.current;
    target?.focus({ preventScroll: true });
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (composing.current || event.altKey || event.ctrlKey) return;
    if (event.key === "Escape" && !event.metaKey && !event.shiftKey) {
      if (consumeFocusKey(event.nativeEvent)) close();
      return;
    }
    const fromQuery = event.target === input.current;
    const enter = fromQuery && !event.metaKey && event.key === "Enter";
    const macFind = isApple && event.metaKey && event.key.toLowerCase() === "g";
    if (!enter && !macFind) return;
    if (enter && !event.shiftKey && available && pageFailed) {
      if (consumeFocusKey(event.nativeEvent)) retryPage();
      return;
    }
    if (enter && available && searchFailed && consumeFocusKey(event.nativeEvent)) {
      search(query);
      return;
    }
    if (canStep && consumeFocusKey(event.nativeEvent))
      runShortcut(event.shiftKey ? "search-previous" : "search-next");
  }

  return (
    <section
      role="search"
      data-terminal-search=""
      aria-label="搜索当前终端"
      onKeyDown={onKeyDown}
      className="absolute inset-x-2 top-2 z-20 ml-auto grid max-w-md gap-2 rounded-control border border-line bg-surface-card p-2 shadow-lift"
    >
      <div className="flex flex-wrap items-center gap-1">
        <Input
          ref={input}
          type="search"
          size="sm"
          aria-label="查找终端内容"
          aria-describedby={statusId}
          placeholder="查找终端内容"
          className="min-w-32 flex-1"
          value={query}
          maxLength={MAX_TERMINAL_SEARCH_QUERY}
          readOnly={!available}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            search(event.currentTarget.value);
          }}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (composing.current) setQuery(value);
            else search(value);
          }}
        />
        <Button
          type="button"
          size="small"
          className="aria-disabled:opacity-50 aria-pressed:bg-accent-dim aria-pressed:text-accent"
          aria-pressed={caseSensitive}
          aria-disabled={!available}
          onClick={() => {
            if (available) changeCase();
          }}
        >
          区分大小写
        </Button>
        <Button
          type="button"
          size="small"
          iconOnly
          aria-label="上一个匹配"
          aria-keyshortcuts={isApple ? "Shift+Enter Meta+Shift+G" : "Shift+Enter"}
          aria-disabled={!canStep}
          className="aria-disabled:opacity-50"
          onClick={() => {
            if (canStep) step(-1);
          }}
        >
          <ChevronUp aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="small"
          iconOnly
          aria-label="下一个匹配"
          aria-keyshortcuts={isApple ? "Enter Meta+G" : "Enter"}
          aria-disabled={!canStep}
          className="aria-disabled:opacity-50"
          onClick={() => {
            if (canStep) step(1);
          }}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
        <Button
          ref={closeButton}
          type="button"
          size="small"
          iconOnly
          aria-label="关闭搜索"
          onClick={close}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <p id={statusId} role="status" aria-live="polite" className="text-label text-fg-muted">
        {statusText(available, result)}
      </p>
      {available && (pageFailed || searchFailed) && (
        <div>
          <Button
            type="button"
            size="small"
            onClick={() => {
              input.current?.focus({ preventScroll: true });
              if (pageFailed) retryPage();
              else search(query);
            }}
          >
            {pageFailed ? "重试加载匹配" : "重试搜索"}
          </Button>
        </div>
      )}
    </section>
  );
}
