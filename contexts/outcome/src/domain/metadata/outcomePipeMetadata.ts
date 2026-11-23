export interface OutcomePipeMetadata {
  readonly [key: string]: string | undefined;
}

export function parseOutcomePipeMetadata(source: string): OutcomePipeMetadata {
  const entries = source
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const separator = part.indexOf(":");
      if (separator === -1) return undefined;
      return [part.slice(0, separator), part.slice(separator + 1)] as const;
    })
    .filter((entry): entry is readonly [string, string] => entry !== undefined);

  return Object.fromEntries(entries);
}
