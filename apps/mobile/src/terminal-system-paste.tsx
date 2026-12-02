import { MAX_TERMINAL_IMAGE_BYTES, terminalImageTypeSchema } from "@sigo/terminals/contract";
import { requireNativeModule, requireNativeView } from "expo";
import { useRef } from "react";
import { Platform, type ViewStyle } from "react-native";
import { z } from "zod";

import { GlassIconButton } from "./ui/index.ts";

const clipboardContent = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string() }),
  z.object({
    kind: z.literal("image"),
    type: terminalImageTypeSchema,
    data: z
      .base64()
      .min(4)
      .max(4 * Math.ceil(MAX_TERMINAL_IMAGE_BYTES / 3)),
  }),
  z.object({ kind: z.enum(["empty", "unsupported", "too-large", "failed"]) }),
]);

const pasteEvent = z.intersection(
  z.object({ id: z.string() }),
  z.union([z.object({ kind: z.literal("start") }), clipboardContent]),
);

export type ClipboardContent = z.infer<typeof clipboardContent>;

const PasteControl =
  Platform.OS === "ios"
    ? requireNativeView<{
        onPaste(event: { nativeEvent: unknown }): void;
        style: ViewStyle;
      }>("SigoTerminalPaste")
    : undefined;

export function TerminalSystemPaste({
  onStart,
}: {
  onStart: () => ((value: ClipboardContent) => void) | undefined;
}) {
  // iOS 的系统控件在开始读取时先报手势，异步结果只能交给同一个手势。
  const pending = useRef<{ id: string; complete: (value: ClipboardContent) => void }>(undefined);

  if (PasteControl)
    return (
      <PasteControl
        style={{ width: 44, height: 44 }}
        onPaste={({ nativeEvent }) => {
          const parsed = pasteEvent.safeParse(nativeEvent);
          if (!parsed.success) return;
          const { id, kind } = parsed.data;
          if (kind === "start") {
            const complete = onStart();
            pending.current = complete && { id, complete };
          } else if (pending.current?.id === id) {
            const { complete } = pending.current;
            pending.current = undefined;
            complete(parsed.data);
          }
        }}
      />
    );

  async function paste() {
    const complete = onStart();
    if (!complete) return;
    try {
      const native = requireNativeModule<{ read(): Promise<unknown> }>("SigoTerminalPaste");
      const parsed = clipboardContent.safeParse(await native.read());
      complete(parsed.data ?? { kind: "failed" });
    } catch {
      complete({ kind: "failed" });
    }
  }
  return (
    <GlassIconButton
      name="clipboard-outline"
      accessibilityLabel="粘贴"
      onPress={() => void paste()}
      testID="terminal-system-paste"
    />
  );
}
