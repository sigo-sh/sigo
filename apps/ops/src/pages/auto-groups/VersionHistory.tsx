/**
 * 版本历史右栏（`web-ops-templates` / `web-ops-lists` 两块板共用，SIGLA-2346）：版本历史 = 变更审计——
 * 版本号、Live、时间、谁、改了什么、原因。模板页可点开某个版本看当时的改动。
 */
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

export interface VersionHistoryItem {
  readonly key: number;
  readonly version: string;
  readonly live: boolean;
  readonly at: string;
  readonly by: string;
  readonly change: string;
  readonly reason: string | null;
  /** 有就能点开（模板页）。 */
  readonly onOpen?: () => void;
}

export function VersionHistory({
  items,
  foot,
}: {
  /** null = 加载中。 */
  readonly items: readonly VersionHistoryItem[] | null;
  readonly foot: string;
}) {
  return (
    <aside
      aria-label="Version history"
      data-thin-scroll
      className="border-hair flex w-[300px] shrink-0 flex-col gap-2 overflow-y-auto border-l px-4 pt-4 pb-8"
    >
      <span className="text-label font-semibold">Version history</span>
      {items === null
        ? [0, 1, 2].map((index) => <Skeleton key={index} className="h-20 w-full" />)
        : items.map((item) => (
            <div
              key={item.key}
              className={cn(
                "rounded-container relative flex flex-col gap-1 px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--color-hair)]",
                item.live && "bg-fill-3",
              )}
            >
              <span className="text-caption flex items-center gap-2">
                <span className="font-mono font-semibold">{item.version}</span>
                {item.live && (
                  <span className="bg-success/14 text-success rounded-full px-1.5 py-px font-medium">
                    Live
                  </span>
                )}
                <span className="flex-1" />
                <span className="text-muted-foreground">{item.at}</span>
              </span>
              <span className="text-label">{item.by}</span>
              <span className="text-caption text-muted-foreground">{item.change}</span>
              {item.reason !== null && (
                <span className="text-caption text-muted-foreground italic">“{item.reason}”</span>
              )}
              {item.onOpen !== undefined && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={item.onOpen}
                  aria-label={`Open ${item.version}`}
                  className="absolute inset-0 h-auto rounded-[inherit]"
                />
              )}
            </div>
          ))}
      <span className="text-caption text-muted-foreground pt-1">{foot}</span>
    </aside>
  );
}
