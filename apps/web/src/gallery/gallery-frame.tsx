import type { ReactNode } from "react";

/** 一页里的一个状态：标题 + 演示区。标题用中文，组件名、prop 取值放 `code`。 */
export function GalleryState({
  title,
  code,
  children,
}: {
  title: string;
  /** 状态对应的组件名或 prop 取值，原样显示在标题后。 */
  code?: string;
  children: ReactNode;
}) {
  return (
    <section data-gallery-state={code ?? title} className="flex flex-col gap-2">
      <h2>
        {title}
        {code && <code className="ml-2">{code}</code>}
      </h2>
      <div className="flex flex-wrap items-start gap-3">{children}</div>
    </section>
  );
}

/** 固定宽度的演示块，避免内容撑满整页后截图随视口变化。 */
export function GalleryBox({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <div className={wide ? "w-full max-w-2xl" : "w-80"}>{children}</div>;
}
