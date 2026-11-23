/** bot 卡片标题里的小标签（Spot / Testnet）。 */
export function CardBadge({ children }: { children: string }) {
  return (
    <span className="text-muted-foreground border-border rounded-control text-label shrink-0 border px-1 leading-4">
      {children}
    </span>
  );
}
