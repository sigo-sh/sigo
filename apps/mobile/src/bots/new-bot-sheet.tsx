// Single-screen mobile Bot creation modal (Decisions 0052 & 0053; no multi-step wizard).
// Provides template presets, swappable halftone avatar, name, optional responsibility, environment selector,
// collapsed Agent selector, and optional file/markdown import for SOUL.md / MEMORY.md / AGENTS.md.
import {
  BOT_AGENT_DRIVERS,
  BOT_PRESETS,
  nextBotAvatar,
  type BotAgentDriver,
  type BotAvatar as BotAvatarModel,
  type BotPresetId,
  type CreateBotRequest,
} from "@sigo/bots/contract";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { AccountComputer } from "../inbox/account-inbox-feed.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { BotAvatar, Button, Callout, Chip, Icon } from "../ui/index.ts";

const AGENT_LABELS: Record<BotAgentDriver, string> = {
  "claude-code": "Claude",
  codex: "Codex",
  opencode: "OpenCode",
};

function initialAvatarForCount(count: number): BotAvatarModel {
  let avatar: BotAvatarModel = BOT_PRESETS[0]?.defaultAvatar ?? { seed: 1, tone: 1 };
  for (let i = 0; i < count; i += 1) {
    avatar = nextBotAvatar(avatar);
  }
  return avatar;
}

export function NewBotModal({
  visible,
  computers,
  existingCount,
  onClose,
  onCreate,
}: {
  readonly visible: boolean;
  readonly computers: readonly AccountComputer[];
  readonly existingCount: number;
  readonly onClose: () => void;
  readonly onCreate: (environmentId: string, request: CreateBotRequest) => Promise<void>;
}) {
  const colors = useThemeColors();
  const onlineComputers = computers.filter((item) => item.online);
  const [preset, setPreset] = useState<BotPresetId>("issue-to-pr");
  const [avatar, setAvatar] = useState<BotAvatarModel>(() => initialAvatarForCount(existingCount));
  const [name, setName] = useState("Iris");
  const [responsibility, setResponsibility] = useState("");
  const [environmentId, setEnvironmentId] = useState<string>(onlineComputers[0]?.id ?? "");
  const [agentDriver, setAgentDriver] = useState<BotAgentDriver>("claude-code");
  const [agentExpanded, setAgentExpanded] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedEnvId = onlineComputers.some((item) => item.id === environmentId)
    ? environmentId
    : (onlineComputers[0]?.id ?? "");

  function selectPreset(id: BotPresetId) {
    setPreset(id);
    const definition = BOT_PRESETS.find((item) => item.id === id);
    if (definition && (!name.trim() || BOT_PRESETS.some((p) => p.defaultName === name))) {
      setName(definition.defaultName);
    }
  }

  async function submit() {
    const trimmedName = name.trim();
    if (!trimmedName || !selectedEnvId || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const request: CreateBotRequest = {
        name: trimmedName,
        preset,
        avatar,
        runtime: "local",
        agentDriver,
        ...(responsibility.trim().length > 0 && { responsibility: responsibility.trim() }),
        ...(importText.trim().length > 0 && { imports: { soul: importText.trim() } }),
      };
      await onCreate(selectedEnvId, request);
      onClose();
    } catch {
      setError("Could not create Bot right now. Check that your computer is online and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView className="flex-1 bg-surface-grouped" testID="new-bot-modal">
        <View
          style={[styles.header, { borderBottomColor: colors.lineHair }]}
          className="flex-row items-center justify-between px-4 py-3"
        >
          <Button size="small" variant="ghost" testID="new-bot-cancel" onPress={onClose}>
            Cancel
          </Button>
          <Text className="text-title font-semibold text-fg">New Bot</Text>
          <Pressable
            testID="new-bot-import-toggle"
            accessibilityRole="button"
            onPress={() => setImportOpen((open) => !open)}
          >
            <Text className="text-label font-medium text-accent">
              {importOpen ? "Hide import" : "Import"}
            </Text>
          </Pressable>
        </View>

        <ScrollView contentContainerClassName="gap-4 p-4 pb-10">
          {error !== null && (
            <Callout tone="destructive" alert testID="new-bot-error">
              {error}
            </Callout>
          )}

          {onlineComputers.length === 0 && (
            <Callout tone="warning" testID="new-bot-no-computer">
              No online computer is connected right now. Bring a computer online to create a Bot.
            </Callout>
          )}

          {/* Presets */}
          <View className="gap-2">
            <Text className="text-label font-semibold text-fg-muted">Template</Text>
            <View className="flex-row flex-wrap gap-2">
              {BOT_PRESETS.map((item) => (
                <Chip
                  key={item.id}
                  on={preset === item.id}
                  testID={`new-bot-preset-${item.id}`}
                  onPress={() => selectPreset(item.id)}
                >
                  {item.label}
                </Chip>
              ))}
            </View>
          </View>

          {/* Avatar + Name */}
          <View className="flex-row items-center gap-3 rounded-card bg-surface-card p-3.5">
            <View className="items-center gap-1.5">
              <BotAvatar seed={avatar.seed} tone={avatar.tone} size="lg" />
              <Pressable
                testID="new-bot-shuffle-avatar"
                accessibilityRole="button"
                accessibilityLabel="Shuffle avatar"
                onPress={() => setAvatar((current) => nextBotAvatar(current))}
                className="flex-row items-center gap-1 rounded-full bg-fill-regular px-2 py-0.5"
              >
                <Icon accessible={false} name="refresh" size={12} color={colors.fgMuted} />
                <Text className="text-caption text-fg-muted">Swap</Text>
              </Pressable>
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-label text-fg-subtle">Name</Text>
              <TextInput
                testID="new-bot-name-input"
                value={name}
                onChangeText={setName}
                placeholder="Bot name"
                placeholderTextColor={colors.fgSubtle}
                className="min-h-[40px] rounded-xl bg-surface-card-dim px-3 text-title text-fg"
              />
            </View>
          </View>

          {/* Responsibility */}
          <View className="gap-1.5 rounded-card bg-surface-card p-3.5">
            <Text className="text-label text-fg-subtle">What it is responsible for (optional)</Text>
            <TextInput
              testID="new-bot-responsibility-input"
              value={responsibility}
              onChangeText={setResponsibility}
              placeholder="e.g. Triage Sentry alerts and open tested fixes"
              placeholderTextColor={colors.fgSubtle}
              multiline
              className="min-h-[64px] rounded-xl bg-surface-card-dim px-3 py-2 text-body text-fg"
            />
          </View>

          {/* Target computer */}
          {onlineComputers.length > 0 && (
            <View className="gap-2 rounded-card bg-surface-card p-3.5">
              <Text className="text-label text-fg-subtle">Computer</Text>
              <View className="flex-row flex-wrap gap-2">
                {onlineComputers.map((computer) => (
                  <Chip
                    key={computer.id}
                    on={selectedEnvId === computer.id}
                    testID={`new-bot-env-${computer.id}`}
                    onPress={() => setEnvironmentId(computer.id)}
                  >
                    {computer.name}
                  </Chip>
                ))}
              </View>
            </View>
          )}

          {/* Collapsed Agent selector */}
          <View className="gap-2 rounded-card bg-surface-card p-3.5">
            <View className="flex-row items-center justify-between">
              <Text className="text-body text-fg">{`Agent · ${AGENT_LABELS[agentDriver]}`}</Text>
              <Pressable
                testID="new-bot-agent-toggle"
                accessibilityRole="button"
                onPress={() => setAgentExpanded((current) => !current)}
              >
                <Text className="text-label font-medium text-accent">
                  {agentExpanded ? "Done" : "Change"}
                </Text>
              </Pressable>
            </View>
            {agentExpanded && (
              <View className="flex-row flex-wrap gap-2 pt-1">
                {BOT_AGENT_DRIVERS.map((driver) => (
                  <Chip
                    key={driver}
                    on={agentDriver === driver}
                    testID={`new-bot-agent-${driver}`}
                    onPress={() => setAgentDriver(driver)}
                  >
                    {AGENT_LABELS[driver]}
                  </Chip>
                ))}
              </View>
            )}
          </View>

          {importOpen && (
            <View className="gap-1.5 rounded-card bg-surface-card p-3.5">
              <Text className="text-label text-fg-subtle">
                Paste SOUL.md, MEMORY.md, or AGENTS.md content
              </Text>
              <TextInput
                testID="new-bot-import-input"
                value={importText}
                onChangeText={setImportText}
                placeholder="# Instructions..."
                placeholderTextColor={colors.fgSubtle}
                multiline
                className="min-h-[88px] rounded-xl bg-surface-card-dim px-3 py-2 font-mono text-label text-fg"
              />
            </View>
          )}

          <Text className="px-1 text-caption text-fg-subtle">
            3 guardrails enabled by default: no unapproved merge to main, pause on sign-in or 2FA,
            and task duration limit.
          </Text>

          <Button
            variant="primary"
            full
            testID="new-bot-submit"
            disabled={!name.trim() || !selectedEnvId || submitting}
            onPress={() => void submit()}
          >
            {submitting ? "Creating…" : "Create Bot"}
          </Button>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
