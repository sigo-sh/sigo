import {
  keyboardPlatformSchema,
  keyboardPreferencesSchema,
  webKeyboardHost,
  WEB_TERMINAL_EXIT_CANDIDATES,
  type KeyboardPreferences,
  type ShortcutOverride,
  type TerminalOptionMode,
  type WebTerminalExit,
} from "@sigo/keymap";
import { useSyncExternalStore } from "react";
import { z } from "zod";

const terminalExitSchema = z.enum(WEB_TERMINAL_EXIT_CANDIDATES);
const legacyPreferencesSchema = z.strictObject({
  version: z.literal(1),
  platform: keyboardPlatformSchema,
  host: z.literal("web"),
  terminalExit: terminalExitSchema,
});

const autoCopyFields = {
  version: z.literal(2),
  platform: keyboardPlatformSchema,
  autoCopy: z.boolean(),
};

const previousPreferencesSchema = z.discriminatedUnion("host", [
  z.strictObject({
    ...autoCopyFields,
    host: z.literal("web"),
    terminalExit: terminalExitSchema.optional(),
  }),
  z.strictObject({ ...autoCopyFields, host: z.literal("desktop") }),
]);

export const terminalKeyboardPreferencesSchema = z.union([
  legacyPreferencesSchema,
  previousPreferencesSchema,
  keyboardPreferencesSchema,
]);

type Host = KeyboardPreferences["host"];
type Calibration = WebTerminalExit | "missing" | "invalid" | "unavailable";
type StoredPreferences =
  | { status: "ready"; value: z.infer<typeof terminalKeyboardPreferencesSchema> }
  | { status: "missing" | "invalid" | "unavailable" };

const maximumPreferencesLength = 32_768;
const preferencesCache = new Map<string, { raw: string; stored: StoredPreferences }>();

function storageKey(host: Host, platform = webKeyboardHost(navigator.userAgent).platform) {
  return `sigo:keyboard:${host}:${platform}`;
}

function read(
  host: Host,
  platform = webKeyboardHost(navigator.userAgent).platform,
): StoredPreferences {
  const key = storageKey(host, platform);
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return { status: "unavailable" };
  }
  if (raw === null) return { status: "missing" };
  if (raw.length > maximumPreferencesLength) return { status: "invalid" };
  const cached = preferencesCache.get(key);
  if (cached?.raw === raw) return cached.stored;
  try {
    const value: unknown = JSON.parse(raw);
    const parsed = terminalKeyboardPreferencesSchema.safeParse(value);
    const stored: StoredPreferences =
      parsed.success && parsed.data.platform === platform && parsed.data.host === host
        ? { status: "ready", value: parsed.data }
        : { status: "invalid" };
    preferencesCache.set(key, { raw, stored });
    return stored;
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
  return stored.status === "ready" && stored.value.version !== 1 && stored.value.autoCopy;
}

const listeners = new Set<() => void>();
const emptyOverrides: readonly ShortcutOverride[] = [];

export function subscribeKeyboardPreferences(listener: () => void) {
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
  return useSyncExternalStore(subscribeKeyboardPreferences, readCalibration);
}

function write(preferences: KeyboardPreferences, stored: StoredPreferences): boolean {
  let saved: boolean;
  const key = storageKey(preferences.host, preferences.platform);
  try {
    const checked = keyboardPreferencesSchema.parse(preferences);
    const { bindings, version: _version, ...fields } = checked;
    const next = JSON.stringify(
      bindings.length > 0 ||
        checked.optionMode !== undefined ||
        (stored.status === "ready" && stored.value.version === 3)
        ? checked
        : previousPreferencesSchema.parse({ ...fields, version: 2 }),
    );
    if (next.length > maximumPreferencesLength) return false;
    localStorage.setItem(key, next);
    saved = localStorage.getItem(key) === next;
  } catch {
    return false;
  }
  for (const listener of listeners) listener();
  return saved;
}

export function saveTerminalKeyboardCalibration(exit: WebTerminalExit): boolean {
  const { platform } = webKeyboardHost(navigator.userAgent);
  const stored = read("web", platform);
  return write(
    {
      version: 3,
      platform,
      host: "web",
      terminalExit: exit,
      autoCopy: autoCopyEnabled(stored),
      bindings: [...overrides(stored)],
      ...optionFields(stored),
    },
    stored,
  );
}

export function readTerminalAutoCopy(host: Host): boolean {
  return autoCopyEnabled(read(host));
}

export function useTerminalAutoCopy(host: Host): boolean {
  return useSyncExternalStore(subscribeKeyboardPreferences, () => readTerminalAutoCopy(host));
}

function optionFields(stored: StoredPreferences): Pick<KeyboardPreferences, "optionMode"> {
  if (
    stored.status !== "ready" ||
    stored.value.version !== 3 ||
    stored.value.optionMode === undefined
  )
    return {};
  return { optionMode: stored.value.optionMode };
}

export function readTerminalOptionMode(host: Host): TerminalOptionMode {
  return optionFields(read(host)).optionMode ?? "native";
}

export function useTerminalOptionMode(host: Host): TerminalOptionMode {
  return useSyncExternalStore(subscribeKeyboardPreferences, () => readTerminalOptionMode(host));
}

export function saveTerminalOptionMode(host: Host, optionMode: TerminalOptionMode) {
  return updatePreferences(host, (current) => ({ ...current, optionMode }));
}

function overrides(stored: StoredPreferences): readonly ShortcutOverride[] {
  return stored.status === "ready" && stored.value.version === 3
    ? stored.value.bindings
    : emptyOverrides;
}

export function readShortcutOverrides(host: Host): readonly ShortcutOverride[] {
  return overrides(read(host));
}

export function useShortcutPreferenceStatus(host: Host): StoredPreferences["status"] {
  return useSyncExternalStore(subscribeKeyboardPreferences, () => read(host).status);
}

function updatePreferences(
  host: Host,
  update: (current: KeyboardPreferences) => KeyboardPreferences,
): "saved" | "invalid" | "unavailable" {
  const { platform } = webKeyboardHost(navigator.userAgent);
  const stored = read(host, platform);
  if (stored.status === "invalid" || stored.status === "unavailable") return stored.status;
  const terminalExit =
    stored.status === "ready" && stored.value.host === "web"
      ? stored.value.terminalExit
      : undefined;
  const fields = {
    version: 3 as const,
    platform,
    autoCopy: autoCopyEnabled(stored),
    bindings: [...overrides(stored)],
    ...optionFields(stored),
  };
  const current =
    host === "web"
      ? { ...fields, host, ...(terminalExit !== undefined && { terminalExit }) }
      : { ...fields, host };
  return write(update(current), stored) ? "saved" : "unavailable";
}

export function saveTerminalAutoCopy(host: Host, autoCopy: boolean) {
  return updatePreferences(host, (current) => ({ ...current, autoCopy }));
}

export function saveShortcutOverrides(
  host: Host,
  expected: readonly ShortcutOverride[],
  bindings: ShortcutOverride[],
) {
  if (readShortcutOverrides(host) !== expected) return "changed";
  return updatePreferences(host, (current) => ({ ...current, bindings }));
}
