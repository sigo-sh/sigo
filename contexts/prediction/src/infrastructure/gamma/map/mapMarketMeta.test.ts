import { describe, expect, it } from "vitest";

import { mapMarketMeta } from "./mapMarketMeta";

describe("mapMarketMeta", () => {
  it("title=question；subtitle=父事件标题（与 title 不同）；icon=市场 image", () => {
    const meta = mapMarketMeta({
      conditionId: "0x1",
      question: "Will Abiy Ahmed be the next Prime Minister of Ethiopia?",
      image: "https://img/market.png",
      groupItemTitle: "Abiy Ahmed",
      events: [{ title: "Next Prime Minister of Ethiopia?" }],
    });
    expect(meta.title).toBe("Will Abiy Ahmed be the next Prime Minister of Ethiopia?");
    expect(meta.subtitle).toBe("Next Prime Minister of Ethiopia?");
    expect(meta.icon).toBe("https://img/market.png");
  });

  it("无父事件 → subtitle 退 groupItemTitle", () => {
    const meta = mapMarketMeta({ question: "Q", groupItemTitle: "Candidate", events: [] });
    expect(meta.title).toBe("Q");
    expect(meta.subtitle).toBe("Candidate");
  });

  it("缺 question → title 退父事件标题", () => {
    const meta = mapMarketMeta({ events: [{ title: "Event T" }] });
    expect(meta.title).toBe("Event T");
    // title 已取自事件 ⇒ subtitle 不再重复同值
    expect(meta.subtitle).toBeNull();
  });

  it("icon 兜底链：市场缺 → 父事件 image → icon", () => {
    expect(mapMarketMeta({ question: "Q", events: [{ image: "https://ev.png" }] }).icon).toBe(
      "https://ev.png",
    );
    expect(mapMarketMeta({ question: "Q", icon: "https://mk-icon.png" }).icon).toBe(
      "https://mk-icon.png",
    );
  });

  it("空串一律归 null（防空 src / 空标题泄漏）", () => {
    const meta = mapMarketMeta({ question: "  ", image: "", icon: "", events: [{ title: "  " }] });
    expect(meta.title).toBeNull();
    expect(meta.subtitle).toBeNull();
    expect(meta.icon).toBeNull();
  });
});
