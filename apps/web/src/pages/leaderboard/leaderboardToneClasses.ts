import type { ValueSignTone } from "@sigla/shared-kernel";

export const LEADERBOARD_TONE_CLASSES: Readonly<Record<ValueSignTone, string>> = {
  up: "text-long",
  down: "text-short",
  neutral: "text-foreground",
};
