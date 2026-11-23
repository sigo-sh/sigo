import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

export function SegmentButton({
  isActive,
  children,
  className,
  testId,
  isDisabled = false,
  onClick,
}: {
  readonly isActive: boolean;
  readonly children: React.ReactNode;
  readonly className?: string;
  readonly testId?: string;
  readonly isDisabled?: boolean;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <Button
      type="button"
      variant="ghost"
      size="small"
      className={cn(
        "rounded-control text-label h-[22px] px-3 py-0 leading-none font-medium",
        isActive
          ? "bg-fill-2 text-foreground hover:bg-fill-2"
          : "text-muted-foreground hover:text-foreground hover:bg-transparent",
        className,
      )}
      aria-pressed={isActive}
      disabled={isDisabled}
      data-testid={testId}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
