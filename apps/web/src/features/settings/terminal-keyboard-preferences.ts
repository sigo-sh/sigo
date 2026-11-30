import { WEB_TERMINAL_EXIT_CANDIDATES, type WebTerminalExit } from "@sigo/keymap";
import { useSyncExternalStore } from "react";
import { z } from "zod";

const operatingSystemSchema = z.enum(["macos", "windows", "linux", "other"]);
export const terminalKeyboardPreferencesSchema = z.strictObject({
  version: z.literal(1),
  platform: operatingSystemSchema,
  host: z.literal("web"),
  terminalExit: z.enum(WEB_TERMINAL_EXIT_CANDIDATES),
});

type Calibration = WebTerminalExit | "missing" | "invalid" | "unavailable";

function operatingSystem(): z.infer<typeof operatingSystemSchema> {
  const { userAgent } = navigator;
  if (/Android|iPad|iPhone/.test(userAgent)) return "other";
  if (/Windows/.test(userAgent)) return "windows";
  if (/Macintosh/.test(userAgent)) return "macos";
  if (/Linux/.test(userAgent)) return "linux";
  return "other";
}

function storageKey(platform = operatingSystem()) {
  return `sigo:keyboard:web:${platform}`;
}

function read(): Calibration {
  let raw: string | null;
  const platform = operatingSystem();
  try {
    raw = localStorage.getItem(storageKey(platform));
  } catch {
    return "unavailable";
  }
  if (raw === null) return "missing";
  if (raw.length > 2048) return "invalid";
  try {
    const value: unknown = JSON.parse(raw);
    const parsed = terminalKeyboardPreferencesSchema.safeParse(value);
    return parsed.success && parsed.data.platform === platform
      ? parsed.data.terminalExit
      : "invalid";
  } catch {
    return "invalid";
  }
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey() || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useTerminalKeyboardCalibration(): Calibration {
  return useSyncExternalStore(subscribe, read);
}

export function saveTerminalKeyboardCalibration(exit: WebTerminalExit): boolean {
  try {
    const platform = operatingSystem();
    const next = terminalKeyboardPreferencesSchema.parse({
      version: 1,
      platform,
      host: "web",
      terminalExit: exit,
    });
    localStorage.setItem(storageKey(platform), JSON.stringify(next));
  } catch {
    return false;
  }
  for (const listener of listeners) listener();
  return read() === exit;
}
