// ⌘K 底栏：键盘提示 + 当前意图的短说明。
import { useLingui } from "@lingui/react/macro";

import { Kbd, KbdGroup } from "@sigla/uikit/ui/kbd";

export function CommandPaletteFooter({ hint }: { readonly hint: string }) {
  const { t } = useLingui();
  return (
    <footer className="text-muted-foreground text-label flex h-10 shrink-0 items-center gap-4 border-t px-4 leading-4">
      <span className="flex items-center gap-1.5">
        <KbdGroup>
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
        </KbdGroup>
        {t`Move`}
      </span>
      <span className="flex items-center gap-1.5">
        <Kbd>{"↵"}</Kbd>
        {t({ message: "Open", context: "open-action" })}
      </span>
      <span className="min-w-0 flex-1 truncate text-right">{hint}</span>
    </footer>
  );
}
