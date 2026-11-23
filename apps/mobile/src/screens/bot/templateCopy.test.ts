import { describe, expect, it } from "vitest";

import { BOT_TEMPLATES } from "@sigla/bot/shell";

import { AVAILABLE_TEMPLATES, TEMPLATE_COPY } from "./templateCopy";

describe("模板文案 msgid 与模板常量逐字一致（source-text-as-id）", () => {
  it.each(AVAILABLE_TEMPLATES)("%s", (key) => {
    const template = BOT_TEMPLATES.find((t) => t.key === key)!;
    const copy = TEMPLATE_COPY[key];
    expect(copy.name.message).toBe(template.name);
    expect(copy.instructions.message).toBe(template.instructions);
    expect(copy.routineName.message).toBe(template.routine.name);
    expect(copy.task.message).toBe(template.routine.task);
  });
});
