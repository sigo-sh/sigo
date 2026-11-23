/* eslint-disable react-refresh/only-export-components -- provider 文件同时导出 hook 与挂载点标识函数 */
import * as React from "react";

// 浮层 portal 的默认挂载点。缺省 null ⇒ Radix 回落 document.body（web 壳行为不变）。
// Design canvas 的 artboard 用它把浮层收进板内（带 data-theme 的容器），见 tooling/design-system。
const PortalContainerContext = React.createContext<HTMLElement | null>(null);

function PortalContainerProvider({
  container,
  children,
}: {
  container: HTMLElement | null;
  children?: React.ReactNode;
}) {
  return (
    <PortalContainerContext.Provider value={container}>{children}</PortalContainerContext.Provider>
  );
}

/** 供各浮层 Portal 取默认挂载点；返回 undefined 让 Radix 用默认 body。 */
function usePortalContainer(): HTMLElement | undefined {
  return React.useContext(PortalContainerContext) ?? undefined;
}

// 每个挂载点自成一个「文档」：Design canvas 一块板上可并排摆多个舞台，各舞台里的模态互不构成层叠。
const scopeIds = new WeakMap<HTMLElement, number>();
let nextScopeId = 1;

/** 挂载点的稳定标识；缺省（portal 到 body）= "body"。供弹窗栈按挂载点分栈。 */
function portalScopeId(container: HTMLElement | null | undefined): string {
  if (!container) return "body";
  let id = scopeIds.get(container);
  if (id === undefined) {
    id = nextScopeId++;
    scopeIds.set(container, id);
  }
  return `container-${id}`;
}

export { PortalContainerProvider, portalScopeId, usePortalContainer };
/* eslint-enable react-refresh/only-export-components -- 与文件头的 disable 成对 */
