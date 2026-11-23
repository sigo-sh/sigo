export function getErrorMessage(error: unknown, fallback = ""): string {
  if (error instanceof Error) return error.message;
  if (typeof error !== "object" || error === null) return fallback;

  const record = error as { message?: unknown; msg?: unknown };
  if (typeof record.message === "string") return record.message;
  if (typeof record.msg === "string") return record.msg;
  return fallback;
}

export function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

export function hasErrorMessage(error: unknown, message: string): boolean {
  return getErrorMessage(error) === message;
}
