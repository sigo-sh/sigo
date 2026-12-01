import { useState } from "react";

import { Card, CardContent, Input, Kbd } from "../../ui/index.ts";
import { filterPaletteRows } from "../workbench/command-palette.ts";
import { useActionPresentation } from "../workbench/use-action-presentation.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { ClipboardSettings } from "./clipboard-settings.tsx";

export function KeyboardSettings() {
  const { host } = useWorkbench();
  return (
    <div className="flex flex-col gap-4">
      <ClipboardSettings desktop={host} />
      <KeyboardActionList desktop={host} />
    </div>
  );
}

function KeyboardActionList({ desktop }: { desktop: boolean }) {
  const [query, setQuery] = useState("");
  const actions = useActionPresentation();
  const rows = filterPaletteRows(actions, query);

  return (
    <section aria-label="快捷键一览" className="flex flex-col gap-3">
      <label htmlFor="keyboard-action-search" className="text-body-sm font-medium">
        搜索动作、按键或作用域
      </label>
      <Input
        id="keyboard-action-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {rows.length > 0 ? (
        <Card>
          <CardContent className="px-4">
            <ul aria-label="应用动作" className="m-0 divide-y divide-line-hair p-0">
              {rows.map((action) => (
                <li
                  key={action.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-2.5 max-sm:grid-cols-1"
                >
                  <div>
                    <span className="text-body font-medium">{action.label}</span>
                    <p className="m-0 text-caption text-fg-muted">
                      {action.scope} · {action.target}
                    </p>
                    <p className="m-0 text-body-sm text-fg-muted">
                      {action.unavailable ? `当前不可用 · ${action.unavailable}` : action.condition}
                    </p>
                  </div>
                  <div className="flex max-w-50 flex-wrap items-start justify-end gap-1 max-sm:justify-start">
                    {action.bindings.length > 0 ? (
                      action.bindings.map((binding, index) => (
                        <span key={binding} className="inline-flex items-center gap-1">
                          {index > 0 && <span className="text-caption text-fg-muted">别名</span>}
                          <Kbd>{binding}</Kbd>
                        </span>
                      ))
                    ) : (
                      <span className="text-body-sm text-fg-muted">未绑定</span>
                    )}
                    {action.mode && (
                      <span className="text-caption text-fg-muted">{action.mode}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : (
        <p role="status" className="m-0 text-body-sm text-fg-muted">
          没有找到匹配的动作
        </p>
      )}
      {!query.trim() && (
        <Card>
          <CardContent className="pt-3 text-body-sm">
            <h3 className="m-0 font-medium">由系统管理</h3>
            <p className="mb-0 text-fg-muted">
              {desktop
                ? "应用隐藏、退出、编辑与窗口菜单的系统角色由桌面宿主管理。"
                : "标签页、窗口、地址栏、打印及浏览器缩放由浏览器管理。"}
            </p>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
