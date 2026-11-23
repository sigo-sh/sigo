import { cn } from "@sigla/uikit/lib/utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("bg-fill rounded-control animate-pulse", className)}
      {...props}
    />
  );
}

export { Skeleton };
