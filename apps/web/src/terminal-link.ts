import {
  terminalReferenceSchema,
  type TerminalReference,
} from "@herdbeat/terminals/contract";

export function terminalHref(reference: TerminalReference): string {
  const query = new URLSearchParams({
    environment: reference.environmentId,
    core: reference.coreId,
    terminal: reference.address,
  });
  return `/?${query}`;
}

export function readTerminalLink(search: string) {
  const query = new URLSearchParams(search);
  const environment = query.getAll("environment");
  const core = query.getAll("core");
  const terminal = query.getAll("terminal");
  if (!environment.length && !core.length && !terminal.length)
    return { kind: "directory" } as const;

  const parsed = terminalReferenceSchema.safeParse({
    environmentId: environment.length === 1 ? environment[0] : undefined,
    coreId: core.length === 1 ? core[0] : undefined,
    address: terminal.length === 1 ? terminal[0] : undefined,
  });
  return parsed.success
    ? ({ kind: "terminal", reference: parsed.data } as const)
    : ({ kind: "invalid" } as const);
}
