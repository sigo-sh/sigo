export function SectionPanel({
  title,
  children,
}: {
  readonly title: React.ReactNode;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <section className="bg-card rounded-container overflow-hidden">
      <header className="border-border/70 text-label border-b px-4 py-[11px] leading-4 font-bold">
        {title}
      </header>
      <div className="px-4 py-3">{children}</div>
    </section>
  );
}
