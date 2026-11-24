import * as React from "react";

import { cn } from "./lib/utils.js";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentPropsWithoutRef<"textarea">>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        className={cn(
          "border-input-well-edge bg-fill-2 placeholder:text-muted-foreground focus-visible:border-input-well-edge-focus aria-invalid:border-destructive rounded-control text-body field-sizing-content min-h-16 w-full border px-3 py-2 transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };
