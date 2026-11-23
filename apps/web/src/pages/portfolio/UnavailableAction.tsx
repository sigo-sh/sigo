import { useId, type ComponentProps, type ReactElement, type ReactNode } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

interface UnavailableActionProps extends Omit<
  ComponentProps<typeof Button>,
  "disabled" | "onClick"
> {
  readonly reason: ReactNode;
}

export function UnavailableAction({
  reason,
  className,
  ...buttonProps
}: UnavailableActionProps): ReactElement {
  const descriptionId = useId();

  return (
    <Tooltip content={reason}>
      {/* eslint-disable jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex -- 原生 disabled button 不可聚焦；外层只承载 tooltip 键盘焦点并拦截行点击，不执行动作。 */}
      <span
        role="group"
        className="inline-flex"
        tabIndex={0}
        aria-describedby={descriptionId}
        onClick={(event) => event.stopPropagation()}
      >
        <Button
          {...buttonProps}
          disabled
          aria-describedby={descriptionId}
          className={cn("pointer-events-none", className)}
        />
        <span id={descriptionId} className="sr-only">
          {reason}
        </span>
      </span>
      {/* eslint-enable jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex -- unavailable trigger 结束。 */}
    </Tooltip>
  );
}
