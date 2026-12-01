import { WEB_TERMINAL_EXIT_CANDIDATES, type WebTerminalExit } from "@sigo/keymap";
import { useSyncExternalStore } from "react";
import { z } from "zod";

const operatingSystemSchema = z.enum(["macos", "windows", "linux", "other"]);
const terminalExitSchema = z.enum(WEB_TERMINAL_EXIT_CANDIDATES);
const legacyPreferencesSchema = z.strictObject({
  version: z.literal(1),
  platform: operatingSystemSchema,
  host: z.literal("web"),
  terminalExit: terminalExitSchema,
});

const autoCopyFields = {
  version: z.literal(2),
  platform: operatingSystemSchema,
  autoCopy: z.boolean(),
};

const currentPreferencesSchema = z.discriminatedUnion("host", [
  z.strictObject({
    ...autoCopyFields,
    host: z.literal("web"),
    terminalExit: terminalExitSchema.optional(),
  }),
  z.strictObject({ ...autoCopyFields, host: z.literal("desktop") }),
]);

export const terminalKeyboardPreferencesSchema = z.union([
  legacyPreferencesSchema,
  currentPreferencesSchema,
]);

type Preferences = z.infer<typeof currentPreferencesSchema>;
type Host = Preferences["host"];
type Platform = Preferences["platform"];
type Calibration = WebTerminalExit | "missing" | "invalid" | "unavailable";
type StoredPreferences =
  | { status: "ready"; value: z.infer<typeof terminalKeyboardPreferencesSchema> }
  | { status: "missing" | "invalid" | "unavailable" };

function operatingSystem(): Platform {
  const { userAgent } = navigator;
  if (/Android|iPad|iPhone/.test(userAgent)) return "other";
  if (/Windows/.test(userAgent)) return "windows";
  if (/Macintosh/.test(userAgent)) return "macos";
  if (/Linux/.test(userAgent)) return "linux";
  return "other";
}

function storageKey(host: Host, platform = operatingSystem()) {
  return `sigo:keyboard:${host}:${platform}`;
}

function read(host: Host, platform = operatingSystem()): StoredPreferences {
  let raw: string | null;
  try {
    raw = localStorage.getItem(storageKey(host, platform));
  } catch {
    return { status: "unavailable" };
  }
  if (raw === null) return { status: "missing" };
  if (raw.length > 2048) return { status: "invalid" };
  try {
    const value: unknown = JSON.parse(raw);
    const parsed = terminalKeyboardPreferencesSchema.safeParse(value);
    return parsed.success && parsed.data.platform === platform && parsed.data.host === host
      ? { status: "ready", value: parsed.data }
      : { status: "invalid" };
  } catch {
    return { status: "invalid" };
  }
}

function readCalibration(): Calibration {
  const stored = read("web");
  if (stored.status !== "ready") return stored.status;
  return stored.value.host === "web" ? (stored.value.terminalExit ?? "missing") : "invalid";
}

function autoCopyEnabled(stored: StoredPreferences): boolean {
  return stored.status === "ready" && stored.value.version === 2 && stored.value.autoCopy;
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === storageKey("web") ||
      event.key === storageKey("desktop")
    )
      listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useTerminalKeyboardCalibration(): Calibration {
  return useSyncExternalStore(subscribe, readCalibration);
}

function write(preferences: Preferences): boolean {
  let saved: boolean;
  const key = storageKey(preferences.host, preferences.platform);
  try {
    const next = JSON.stringify(currentPreferencesSchema.parse(preferences));
    localStorage.setItem(key, next);
    saved = localStorage.getItem(key) === next;
  } catch {
    return false;
  }
  for (const listener of listeners) listener();
  return saved;
}

export function saveTerminalKeyboardCalibration(exit: WebTerminalExit): boolean {
  const platform = operatingSystem();
  return write({
    version: 2,
    platform,
    host: "web",
    terminalExit: exit,
    autoCopy: autoCopyEnabled(read("web", platform)),
  });
}

export function readTerminalAutoCopy(host: Host): boolean {
  return autoCopyEnabled(read(host));
}

export function useTerminalAutoCopy(host: Host): boolean {
  return useSyncExternalStore(subscribe, () => readTerminalAutoCopy(host));
}

export function saveTerminalAutoCopy(
  host: Host,
  autoCopy: boolean,
): "saved" | "invalid" | "unavailable" {
  const platform = operatingSystem();
  const stored = read(host, platform);
  if (stored.status === "invalid" || stored.status === "unavailable") return stored.status;
  const terminalExit =
    stored.status === "ready" && stored.value.host === "web"
      ? stored.value.terminalExit
      : undefined;
  const fields = { version: 2, platform, autoCopy } as const;
  const next =
    host === "web"
      ? { ...fields, host, ...(terminalExit !== undefined && { terminalExit }) }
      : { ...fields, host };
  return write(next) ? "saved" : "unavailable";
}
