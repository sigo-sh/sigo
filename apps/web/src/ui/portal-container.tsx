import * as React from "react";

// 浮层 portal 的默认挂载点。缺省 null ⇒ Radix 回落 document.body。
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

// 每个挂载点自成一个“文档”：同一块板上并排摆多个舞台时，各自模态级层级互不干扰。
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
