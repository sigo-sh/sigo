import * as React from "react";

import { Button } from "@sigla/uikit/ui/button";

type BuySellButtonProps = Omit<React.ComponentPropsWithoutRef<typeof Button>, "variant">;

const BuyButton = React.forwardRef<HTMLButtonElement, BuySellButtonProps>(
  ({ className, ...props }, ref) => (
    <Button ref={ref} variant="buy" size="large" className={className} {...props} />
  ),
);
BuyButton.displayName = "BuyButton";

const SellButton = React.forwardRef<HTMLButtonElement, BuySellButtonProps>(
  ({ className, ...props }, ref) => (
    <Button ref={ref} variant="sell" size="large" className={className} {...props} />
  ),
);
SellButton.displayName = "SellButton";

export { BuyButton, SellButton };
