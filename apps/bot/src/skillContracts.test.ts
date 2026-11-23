import { describe, expect, it } from "vitest";

import {
  GMAIL_CONNECTOR,
  GOOGLE_CALENDAR_CONNECTOR,
  GOOGLE_DRIVE_CONNECTOR,
  NOTION_CONNECTOR,
  TELEGRAM_CONNECTOR,
} from "@sigla/connectors/server";
import { NO_TRAINING_CONNECTOR_IDS } from "@sigla/skills/server";
import { HL_CONNECTOR } from "@sigla/trade-execution/server";

// skills 与其它 context 之间的契约守门（ADR-0327 规则一：skills 不 import 它们，只有组合根看得见两边）。

describe("skills 的跨 context 契约", () => {
  it("skill 版本的不可训练名单 = 全部官方清单里 dataUse 为 no_training 的 connector（ADR-0307 §7.6 不变量 2）", () => {
    const manifests = [
      HL_CONNECTOR,
      GOOGLE_CALENDAR_CONNECTOR,
      GOOGLE_DRIVE_CONNECTOR,
      NOTION_CONNECTOR,
      TELEGRAM_CONNECTOR,
      GMAIL_CONNECTOR,
    ];
    expect([...NO_TRAINING_CONNECTOR_IDS].sort()).toEqual(
      manifests
        .filter((manifest) => manifest.dataUse === "no_training")
        .map((manifest) => manifest.id)
        .sort(),
    );
  });
});
