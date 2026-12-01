import { z } from "zod";

import { isShortcutId, type ShortcutId } from "./desktop-defaults.ts";
import { WEB_TERMINAL_EXIT_CANDIDATES } from "./terminal-focus.ts";

const platforms = ["macos", "windows", "linux", "other"] as const;
const modifierNames = ["Control", "Alt", "Shift", "Meta"] as const;
const scopeNames = ["workbench", "terminal"] as const;

export type KeyboardPlatform = (typeof platforms)[number];
export type ShortcutModifier = (typeof modifierNames)[number];
export type BindingScope = (typeof scopeNames)[number];

export type ShortcutTrigger =
  | { kind: "character"; key: string; modifiers: ShortcutModifier[] }
  | { kind: "named"; key: string; modifiers: ShortcutModifier[] }
  | { kind: "physical"; code: string; modifiers: ShortcutModifier[] };

type OverrideScope = { action: ShortcutId; scope: BindingScope };
export type ShortcutOverride = OverrideScope &
  (
    | {
        kind: "bind";
        trigger: ShortcutTrigger;
        aliases?: ShortcutTrigger[] | undefined;
        allowProgramInput?: boolean | undefined;
        keepDefault?: boolean | undefined;
      }
    | { kind: "unbound" }
    | { kind: "disabled" }
    | { kind: "terminal"; scope: "terminal"; triggers: ShortcutTrigger[] }
  );

type PreferencesFields = {
  version: 3;
  platform: KeyboardPlatform;
  autoCopy: boolean;
  bindings: ShortcutOverride[];
  optionMode?: TerminalOptionMode | undefined;
};
const terminalOptionModes = {
  native: "native",
  leftAlt: "leftAlt",
  rightAlt: "rightAlt",
  bothAlt: "bothAlt",
} as const;
export const terminalOptionModeSchema: z.ZodEnum<typeof terminalOptionModes> =
  z.enum(terminalOptionModes);
export type TerminalOptionMode = z.infer<typeof terminalOptionModeSchema>;
export type KeyboardPreferences = PreferencesFields &
  (
    | { host: "web"; terminalExit?: (typeof WEB_TERMINAL_EXIT_CANDIDATES)[number] | undefined }
    | { host: "desktop" }
  );

export const keyboardPlatformSchema: z.ZodType<KeyboardPlatform> = z.enum(platforms);
const modifier = z.enum(modifierNames);
const modifiers = z
  .array(modifier)
  .max(4)
  .refine((keys) => new Set(keys).size === keys.length);
const code = z
  .string()
  .regex(
    /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Arrow(?:Up|Down|Left|Right)|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal|Comma|Enter|Equal|Clear|ParenLeft|ParenRight)|Intl(?:Backslash|Ro|Yen)|Backquote|Backslash|Bracket(?:Left|Right)|Comma|Equal|Minus|Period|Quote|Semicolon|Slash|Space|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Pause|ContextMenu)$/,
  );
const character = z.string().refine((key) => /^\P{C}$/u.test(key));
const namedKey = z
  .string()
  .regex(
    /^(?:F(?:[1-9]|1[0-9]|2[0-4])|Arrow(?:Up|Down|Left|Right)|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Clear|Pause|PrintScreen|ContextMenu)$/,
  );

export const shortcutTriggerSchema: z.ZodType<ShortcutTrigger> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("character"), key: character, modifiers }),
  z.strictObject({ kind: z.literal("physical"), code, modifiers }),
  z.strictObject({ kind: z.literal("named"), key: namedKey, modifiers }),
]);

const overrideFields = {
  action: z.custom<ShortcutId>(isShortcutId),
  scope: z.enum(scopeNames),
};

export const shortcutOverrideSchema: z.ZodType<ShortcutOverride> = z.discriminatedUnion("kind", [
  z.strictObject({
    ...overrideFields,
    kind: z.literal("bind"),
    trigger: shortcutTriggerSchema,
    aliases: z.array(shortcutTriggerSchema).max(4).optional(),
    allowProgramInput: z.boolean().optional(),
    keepDefault: z.boolean().optional(),
  }),
  z.strictObject({ ...overrideFields, kind: z.literal("unbound") }),
  z.strictObject({ ...overrideFields, kind: z.literal("disabled") }),
  z.strictObject({
    ...overrideFields,
    kind: z.literal("terminal"),
    scope: z.literal("terminal"),
    triggers: z.array(shortcutTriggerSchema).max(5),
  }),
]);

export const shortcutOverridesSchema: z.ZodType<ShortcutOverride[]> = z
  .array(shortcutOverrideSchema)
  .max(64)
  .refine((entries) => new Set(entries.map(({ action }) => action)).size === entries.length);

const preferencesFields = {
  version: z.literal(3),
  platform: keyboardPlatformSchema,
  autoCopy: z.boolean(),
  bindings: shortcutOverridesSchema,
  optionMode: terminalOptionModeSchema.optional(),
};

export const keyboardPreferencesSchema: z.ZodType<KeyboardPreferences> = z.discriminatedUnion(
  "host",
  [
    z.strictObject({
      ...preferencesFields,
      host: z.literal("web"),
      terminalExit: z.enum(WEB_TERMINAL_EXIT_CANDIDATES).optional(),
    }),
    z.strictObject({ ...preferencesFields, host: z.literal("desktop") }),
  ],
);
