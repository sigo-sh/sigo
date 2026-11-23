// 代码弹窗两块（查看 / 编辑与对比）共用的小件：工具条、代码区容器。
import type { ReactNode } from "react";

export function Toolbar({ children }: { readonly children: ReactNode }) {
  return (
    <div className="border-hair -mx-5 flex min-h-11 items-center gap-2 border-y px-5 py-1.5">
      {children}
    </div>
  );
}

export function CodeBody({
  children,
  testId,
}: {
  readonly children: ReactNode;
  readonly testId: string;
}) {
  return (
    <div data-testid={testId} className="-mx-5 max-h-[60vh] overflow-auto">
      {children}
    </div>
  );
}
