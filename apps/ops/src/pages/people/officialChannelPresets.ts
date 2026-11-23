/** 建官方群的频道预设（受众 × 发言权，ADR-0278 §6，SIGLA-2346）。 */
export type ChannelPreset = "members" | "announcements" | "staff";

export const PRESET: Record<
  ChannelPreset,
  {
    label: string;
    desc: string;
    tag: string;
    audience: "members" | "staff";
    postPolicy: "everyone" | "staff";
  }
> = {
  members: {
    label: "Members · everyone can post",
    desc: "Everyone can post",
    tag: "Members",
    audience: "members",
    postPolicy: "everyone",
  },
  announcements: {
    label: "Members · only staff can post",
    desc: "Only staff can post",
    tag: "Members",
    audience: "members",
    postPolicy: "staff",
  },
  staff: {
    label: "Staff only",
    desc: "Moderators and operators",
    tag: "Staff",
    audience: "staff",
    postPolicy: "staff",
  },
};

export interface ChannelDraft {
  readonly id: number;
  readonly name: string;
  readonly preset: ChannelPreset;
}
