/**
 * MarketSelector 底部快捷键提示，与实际全局键位保持一一对应。
 */
import { useLingui } from "@lingui/react/macro";

const isMac = (): boolean => {
  if (typeof window === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(window.navigator.userAgent);
};

interface ShortcutItem {
  readonly label: string;
  readonly keys: ReadonlyArray<string>;
}

export function SymbolShortcutsFooter() {
  const { t } = useLingui();
  const mac = isMac();
  const items: ReadonlyArray<ShortcutItem> = [
    { label: t`Open / close`, keys: [mac ? "⌘K" : "Ctrl+K"] },
    { label: t`Switch tab`, keys: ["←", "→"] },
    { label: t`Navigate`, keys: ["↑", "↓"] },
    { label: t`Select`, keys: ["Enter"] },
    { label: t`Favorite`, keys: [mac ? "⌘S" : "Ctrl+S"] },
    { label: t({ message: "Close", context: "dialog-action" }), keys: ["Esc"] },
  ];

  return (
    <div className="border-border text-muted-foreground text-label flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t px-3 py-2">
      {items.map((it) => (
        <div key={it.label} className="flex items-center gap-1.5">
          <span>{it.label}</span>
          {it.keys.map((k) => (
            <kbd
              key={k}
              className="outline-fill text-foreground rounded-control text-label inline-flex h-4.5 min-w-4.5 items-center justify-center px-1 leading-none font-normal outline outline-1"
            >
              {k}
            </kbd>
          ))}
        </div>
      ))}
    </div>
  );
}
