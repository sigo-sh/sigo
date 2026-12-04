import { useEffect, useState } from "react";

import { Button } from "../../ui/index.ts";
import { readDevHudSections } from "./dev-hud-registry.ts";
import { isDevHudEnabled, resetDevHud } from "./dev-hud-runtime.ts";

/** 面板刷新间隔：够看清分布变化，又不跟按键抢主线程。 */
const REFRESH_MS = 250;

type Snapshot = ReturnType<typeof readDevHudSections>;

/**
 * 开发悬浮面板（SIGO-176）：开关打开时浮在右下角，按登记表列出各分区。
 * 只供开发者看，不在设计稿范围内；开关关闭时什么都不渲染。
 */
export function DevHud() {
  if (!isDevHudEnabled()) return null;
  return <DevHudPanel />;
}

function DevHudPanel() {
  const [sections, setSections] = useState<Snapshot>([]);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (collapsed) return;
    const refresh = () => setSections(readDevHudSections());
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [collapsed]);

  return (
    <aside
      aria-label="Dev HUD"
      className="fixed right-2 bottom-2 z-(--z-tooltip) max-h-[70vh] w-96 overflow-auto rounded-card border border-line-hair bg-surface-modal p-2 font-mono text-caption text-fg shadow-lg"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-fg-muted">Dev HUD</span>
        <span className="flex gap-1">
          <Button size="small" variant="ghost" onClick={resetDevHud}>
            Clear
          </Button>
          <Button size="small" variant="ghost" onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? "Expand" : "Collapse"}
          </Button>
        </span>
      </div>
      {!collapsed &&
        sections.map((section) => (
          <section key={section.id} className="mt-2">
            <h2 className="text-caption text-fg-muted">{section.title}</h2>
            <table className="w-full tabular-nums">
              <tbody>
                {section.rows.map((row) => (
                  <tr key={row.label}>
                    <th scope="row" className="pr-2 text-left font-normal text-fg-subtle">
                      {row.label}
                    </th>
                    <td className="text-right">{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
    </aside>
  );
}
