import type { ReactNode } from "react";

/**
 * 群页的整页面板（照 `web-group-gates` / `web-group-first` 稿 panel）：被封禁 / 被移出私密群 / 不存在 / 虚群 / 出错。
 * 居中：可选头像（48px 币种圆 / 图标圆）+ 一句说明 + 可选次行 + 动作。
 */
export function GroupGatePanel({
  testId,
  leading,
  message,
  sub,
  children,
}: {
  readonly testId: string;
  readonly leading?: ReactNode;
  readonly message: ReactNode;
  readonly sub?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
    >
      {leading}
      <p className="text-body text-muted-foreground w-full max-w-[420px] px-6 [overflow-wrap:anywhere]">
        {message}
      </p>
      {sub !== undefined && sub !== null && (
        <p
          data-testid={`${testId}-sub`}
          className="text-caption text-text-3 w-full max-w-[420px] px-6 [overflow-wrap:anywhere]"
        >
          {sub}
        </p>
      )}
      {children !== undefined && <div className="flex gap-2">{children}</div>}
    </div>
  );
}

/** 面板头像位的图标圆（48px，fill-2 底，照稿封禁的禁止图标）。 */
export function GroupGateIcon({ children }: { readonly children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="bg-fill-2 text-muted-foreground flex size-12 items-center justify-center rounded-full [&_svg]:size-[22px]"
    >
      {children}
    </span>
  );
}
