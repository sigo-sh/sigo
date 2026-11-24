import * as React from "react";

import { cn } from "./lib/utils.js";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentPropsWithoutRef<"textarea">>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        className={cn(
          "field-sizing-content min-h-16 w-full rounded-control border border-input-well-edge bg-fill-2 px-3 py-2 text-body transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-input-well-edge-focus disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
          className,
        )}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };
