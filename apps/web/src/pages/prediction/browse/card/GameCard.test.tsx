// @vitest-environment jsdom
/**
 * GameCard 的**结构闸**（PRD D1/D2/D3/D5/D9，票 01）。
 *
 * 🔴 这里**测不了溢出**：jsdom 不做布局，`clientHeight`/`scrollHeight` 恒 0 ⇒ 在这一层写高度断言是恒绿的
 * 空断言。「内容画在卡里」那条只能长在 Playwright（见 `e2e/specs/prediction-journey.spec.ts`）。本文件守的是
 * 这张卡的**元素在场与缺席**：没有标题头、`%` 不是 `¢`、按钮不印价、三个链接同一目的地且不嵌套。
 */
import type { ReactElement, ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { predictionRuntimeSlot, type GamePredictionCardView } from "@sigla/prediction";
import { createTestPredictionRuntime } from "@sigla/prediction/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { GameCard } from "./GameCard";

/** `$locale`/`$eventSlug` 占位 → 真值（够验「三个链接同一目的地」）。 */
function href(to: string, params: Record<string, string>): string {
  return to.replace(/\$(\w+)/g, (_, key: string) => params[key] ?? "");
}

/**
 * 只替掉**要 router context 的两件**（typed `Link` / `useParams`）——真身要整棵路由树才渲得出来。
 * `isLiveGame` 等纯计算一律走真身：本文件的 live/非-live 两态断言测的正是「那个谓词真的被喂进去了」。
 */
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params: Record<string, string>;
    children: ReactNode;
  }) => (
    <a href={href(to, params)} {...rest}>
      {children}
    </a>
  ),
}));

/**
 * WS 实时价的桩：**逐 token 可控**（不是一个全局返回值）——两侧各订自己那条，桩也必须按 token 分叉，
 * 否则「把第一侧的实时价广播给两侧」这类错接线在这一层恒绿。空 = 未到价（冷启动）。
 */
const livePrices = new Map<string, string>();

/** live 三分量 / 记分板可覆盖的 game 卡夹具（默认 = 正在进行、比分 1-0 的第 2 局 CS2 比赛）。 */
function gameCard(overrides: Partial<GamePredictionCardView> = {}): GamePredictionCardView {
  return {
    kind: "game",
    eventId: "esp-cs2",
    slug: "cs2-navi-vs-faze",
    title: "CS2: NAVI vs FaZe",
    imageUrl: "https://img/cs2.png",
    volume: new BigNumber(5_000_000),
    endDateIso: "2099-01-01T00:00:00Z",
    live: true,
    ended: false,
    startTimeIso: "2020-01-01T00:00:00Z",
    outcomes: [
      {
        title: "NAVI",
        tokenId: "t-navi",
        chance: new BigNumber(0.62),
        cents: new BigNumber(62),
        // 逐队不同：两侧同值时「把第一侧广播给两侧」这类错映射恒绿
        logoUrl: "https://logos/navi.png",
        accent: {
          surface: "#107040",
          textLight: "oklch(0.4812 0.1135 154.80)",
          textDark: "oklch(0.6800 0.1135 154.80)",
        },
        score: "1",
        record: null,
      },
      {
        title: "FaZe",
        tokenId: "t-faze",
        chance: new BigNumber(0.38),
        cents: new BigNumber(38),
        logoUrl: "https://logos/faze.png",
        accent: {
          surface: "#3e7fe0",
          textLight: "oklch(0.6033 0.1620 258.40)",
          textDark: "oklch(0.6800 0.1620 258.40)",
        },
        score: "0",
        record: null,
      },
    ],
    draw: null,
    spread: null,
    total: null,
    finished: false,
    gameNumber: 2,
    leagueSlug: "counter-strike-2",
    ...overrides,
  };
}

/** 只改一侧的 outcome（其余保持默认夹具）。 */
function withOutcome(
  index: 0 | 1,
  patch: Partial<GamePredictionCardView["outcomes"][number]>,
): GamePredictionCardView {
  const base = gameCard();
  const outcomes: GamePredictionCardView["outcomes"] = [
    index === 0 ? { ...base.outcomes[0], ...patch } : base.outcomes[0],
    index === 1 ? { ...base.outcomes[1], ...patch } : base.outcomes[1],
  ];
  return { ...base, outcomes };
}

/** 两侧队色一起改（撞色回退是**两侧一起**的，见 domain `resolveTeamAccents`）。 */
function withAccent(accent: GamePredictionCardView["outcomes"][number]["accent"]) {
  const base = gameCard();
  return {
    ...base,
    outcomes: [
      { ...base.outcomes[0], accent },
      { ...base.outcomes[1], accent },
    ],
  } satisfies GamePredictionCardView;
}

/** 两侧比分一起改（投影只产出「两侧都有」或「两侧都无」，见 domain `pairScores`）。 */
function withScores(score: string | null): GamePredictionCardView {
  const base = gameCard();
  return {
    ...base,
    outcomes: [
      { ...base.outcomes[0], score },
      { ...base.outcomes[1], score },
    ],
  };
}

function renderCard(node: ReactElement) {
  i18n.load("en", {});
  i18n.activate("en");
  return render(
    <RuntimeRegistryProvider
      create={() => [
        bindRuntime(predictionRuntimeSlot, createTestPredictionRuntime({ livePrices }).runtime),
      ]}
    >
      <I18nProvider i18n={i18n}>{node}</I18nProvider>
    </RuntimeRegistryProvider>,
  );
}

afterEach(() => {
  cleanup();
  livePrices.clear();
});

describe("GameCard — 官方紧凑档结构", () => {
  it("没有事件标题、没有事件缩略图（两队行本身就是标题面）——卡上的图只有两张队标", () => {
    renderCard(<GameCard card={gameCard()} />);

    const article = screen.getByRole("article");
    expect(article.textContent).not.toContain("CS2: NAVI vs FaZe");
    expect([...article.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      "https://logos/navi.png",
      "https://logos/faze.png",
    ]);
    // 事件缩略图（`imageUrl`）不该出现在卡上——夹具里它存在，只是这张卡不消费它
    expect(article.innerHTML).not.toContain("https://img/cs2.png");
  });

  it("两队各一行印 `%`，按钮印队名且**不印价**", () => {
    renderCard(<GameCard card={gameCard()} />);

    const article = screen.getByRole("article");
    expect(article.textContent).toContain("62%");
    expect(article.textContent).toContain("38%");
    // 口径是 `%` 不是 `¢`（PRD D3；官方紧凑档与 binary/multi 卡统一）
    expect(article.textContent).not.toContain("¢");
    // 队名出现两次 = 行 + 按钮。按钮那份的**可及名恰好等于队名**（`{ name }` 是全串相等匹配）
    // ⇒ 这两条查得到就等于「按钮上除了队名没有别的」，价加回来立刻查不到。
    expect(screen.getByRole("link", { name: "NAVI" })).toBeDefined();
    expect(screen.getByRole("link", { name: "FaZe" })).toBeDefined();
  });

  it("三个链接（行区 + 两个按钮）同一目的地，且 DOM 里没有 `<a>` 嵌 `<a>`", () => {
    renderCard(<GameCard card={gameCard()} />);

    const article = screen.getByRole("article");
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(3);
    expect(new Set(links.map((el) => el.getAttribute("href")))).toEqual(
      new Set(["/en-US/prediction/markets/cs2-navi-vs-faze"]),
    );
    expect(article.querySelectorAll("a a")).toHaveLength(0);
  });
});

/**
 * 两队概率接实时价（PRD D4，票 05）。与多候选卡逐行订阅**同一个 hook**（`useLiveProbability`）⇒ 共享
 * 同一条 socket、同 token 只订一次由 transport/CoinFeed 双层 refcount 内化，壳这边没有第二套接线可测。
 * 这一层守的是**覆盖与回退的方向**：到价用实时、未到价用 REST 快照，且两侧各认各的 token。
 */
describe("GameCard — 两队概率接实时价（PRD D4）", () => {
  /**
   * 两个 `%` 读数**按行序**取（卡上只有这两处印 `%`）。断言必须带顺序：只查「包含 71% 与 29%」的话，
   * 两侧接反（各拿对面那条订阅）照样绿。
   */
  function chanceCells(): string[] {
    return screen.getByRole("article").textContent?.match(/\d+%/g) ?? [];
  }

  it("两侧都到价 → 各印各自的实时概率，REST 快照不再出现", async () => {
    livePrices.set("t-navi", "0.71");
    livePrices.set("t-faze", "0.29");
    renderCard(<GameCard card={gameCard()} />);

    await waitFor(() => {
      expect(chanceCells()).toEqual(["71%", "29%"]);
    });
  });

  it("未到价（冷启动）→ 回退 REST 快照", () => {
    renderCard(<GameCard card={gameCard()} />);

    expect(chanceCells()).toEqual(["62%", "38%"]);
  });

  it("只有一侧到价 → 该侧走实时、另一侧仍是快照（逐 token 订阅，不是一侧广播两侧）", async () => {
    livePrices.set("t-navi", "0.71");
    renderCard(<GameCard card={gameCard()} />);

    // 两数之和 ≠ 100% 是**有意的**：两侧各有各的 book，不拿一侧取补数（见 `TeamRow` JSDoc）
    await waitFor(() => {
      expect(chanceCells()).toEqual(["71%", "38%"]);
    });
  });
});

describe("GameCard — footer 的 live / 未开打两态（PRD D9）", () => {
  it("进行中 → 印赛程进度，不印开赛时间", () => {
    renderCard(<GameCard card={gameCard()} />);

    const article = screen.getByRole("article");
    expect(article.textContent).toContain("GAME 2");
    // 开赛时间被 live 那一格顶掉（`formatStartTime` 不印年份 ⇒ 断言只能钉「Jan 1」，写成 `Jan 1, 2020`
    // 是条永远为真的空断言）
    expect(article.textContent).not.toContain("Jan 1");
  });

  it("进行中但 `period` 非 `n/m`（mlb `Top 1st` / 网球 `S3`）→ 回落通用 live 标记", () => {
    renderCard(<GameCard card={gameCard({ gameNumber: null })} />);

    const article = screen.getByRole("article");
    expect(article.textContent).toContain("LIVE");
    expect(article.textContent).not.toContain("GAME");
    expect(article.textContent).not.toContain("Jan 1");
  });

  it("未开打（startTime 在未来）→ 印开赛时间，不印赛程进度", () => {
    renderCard(<GameCard card={gameCard({ live: false, startTimeIso: "2099-03-04T15:30:00Z" })} />);

    const article = screen.getByRole("article");
    expect(article.textContent).not.toContain("GAME 2");
    expect(article.textContent).not.toContain("LIVE");
    // 时刻随本机时区变 ⇒ 只钉「日期部分印出来了」，别把断言写成某个固定时刻
    expect(article.textContent).toContain("Mar");
  });

  it("已结束（ended）→ 走同一条非-live 分支：不印赛程进度、改印开赛时间（`live=true` 也一样）", () => {
    renderCard(<GameCard card={gameCard({ ended: true })} />);

    const article = screen.getByRole("article");
    expect(article.textContent).not.toContain("GAME 2");
    expect(article.textContent).not.toContain("LIVE");
    expect(article.textContent).toContain("Jan 1");
  });
});

/**
 * footer 那格联赛 / 项目名（PRD D13）。归属 slug 由投影给、显示名走 curated 字典（`useLeagueLabel`）
 * ——这一层守的是**成交量之后印出来了**，以及**缺文案 / 无归属时那一格整个不印**（不回落裸 slug）。
 */
describe("GameCard — footer 的联赛 / 项目名（PRD D13）", () => {
  /** 整张卡的文本（footer 那格在这里唯一；`textContent` 会把 `·` 与名字连在一起）。 */
  function cardText(): string {
    return screen.getByRole("article").textContent ?? "";
  }

  it("印 curated 字典里的显示名，且排在成交量之后", () => {
    renderCard(<GameCard card={gameCard()} />);

    // slug 是 `counter-strike-2`、字典给的是 `CS2` ⇒ 印的是文案不是 slug
    expect(cardText()).toContain("· CS2");
    expect(cardText()).not.toContain("counter-strike-2");
    // 次序：成交量在前、联赛在后（官方紧凑档就是这个次序）
    expect(cardText().indexOf("Vol.")).toBeLessThan(cardText().indexOf("CS2"));
  });

  it("字典缺该档（不在册的 `wta-tour`）→ 那一格整个不印，绝不回落成裸 slug", () => {
    renderCard(<GameCard card={gameCard({ leagueSlug: "wta-tour" })} />);

    expect(cardText()).not.toContain("wta-tour");
    expect(cardText()).not.toContain("·");
  });

  it("无归属（投影给 null）→ 那一格不印", () => {
    renderCard(<GameCard card={gameCard({ leagueSlug: null })} />);

    expect(cardText()).not.toContain("·");
  });
});

/**
 * 🔴 「比分只在进行中出」这条判据**只能在这一层测**：它要 `now`，而 domain 投影里没有时钟（票 01 决策
 * ——不给 `projectPredictionCard` 加 `now`）。投影那边测的是「解析出什么」，这边测「什么时候印」。
 */
describe("GameCard — 比分列的出场判据（PRD D9）", () => {
  /** 队行里那一格比分（走 testid：`62%` 那格也是数字，靠文本形状分不开）。 */
  function scoreCells(): string[] {
    return screen.queryAllByTestId("team-score").map((el) => el.textContent ?? "");
  }

  it("进行中 → 每队行印该队比分", () => {
    renderCard(<GameCard card={gameCard()} />);
    expect(scoreCells()).toEqual(["1", "0"]);
  });

  it("未开打 → **比分列整列不渲**（不是印成空格 / 0）", () => {
    renderCard(<GameCard card={gameCard({ live: false, startTimeIso: "2099-03-04T15:30:00Z" })} />);
    expect(scoreCells()).toEqual([]);
  });

  it("已结束 → 比分列整列不渲（定格的比分不该被误读成正在进行）", () => {
    renderCard(<GameCard card={gameCard({ ended: true })} />);
    expect(scoreCells()).toEqual([]);
  });

  it("未命中白名单（投影给的两侧都是 null）→ 整列不渲", () => {
    // 「一侧解不出就两侧一起清空」是 domain 的不变量（`pairScores`）⇒ 这里喂的是它的输出形态：
    // 半列的视图模型投影根本造不出来，那条断言在 `predictionCard.test.ts`。
    renderCard(<GameCard card={withScores(null)} />);
    expect(scoreCells()).toEqual([]);
  });
});

/**
 * 队色按钮（PRD D10 / D11）。**撞色判定与明度钳制不在这一层**——它们是 domain 的输出（见
 * `predictionCard.test.ts` 那三对实测夹具）；这边测的是「投影给的那份配色真的接到了 DOM 上」，
 * 以及 accent 为 null 时按钮长什么样。
 */
describe("GameCard — 队品牌色按钮", () => {
  /** 按钮那三个 `<a>` 里的两个（行区那个是第一个）。 */
  function teamButtons(): HTMLElement[] {
    return screen.getAllByRole("link").slice(1);
  }

  it("两侧各拿自己的队色：遮罩底色 + 两个主题的字色都进 CSS 变量", () => {
    renderCard(<GameCard card={gameCard()} />);

    // 逐侧取值 ⇒「把第一侧广播给两侧」这类错接线红
    expect(teamButtons().map((el) => el.style.getPropertyValue("--team-surface"))).toEqual([
      "#107040",
      "#3e7fe0",
    ]);
    expect(teamButtons().map((el) => el.style.getPropertyValue("--team-text"))).toEqual([
      "oklch(0.4812 0.1135 154.80)",
      "oklch(0.6033 0.1620 258.40)",
    ]);
    // 暗色档那份也得下去——只接亮色那份的话，暗底不可读的 bug 在这一层没有红灯
    expect(teamButtons().map((el) => el.style.getPropertyValue("--team-text-dark"))).toEqual([
      "oklch(0.6800 0.1135 154.80)",
      "oklch(0.6800 0.1620 258.40)",
    ]);
    expect(screen.getAllByTestId("team-accent-surface")).toHaveLength(2);
  });

  it("两队撞色（投影把两侧一起回退成 null）→ 两个按钮都是中性面，一处队色都不留", () => {
    renderCard(<GameCard card={withAccent(null)} />);

    expect(screen.queryAllByTestId("team-accent-surface")).toHaveLength(0);
    expect(teamButtons().map((el) => el.getAttribute("style"))).toEqual([null, null]);
    for (const button of teamButtons()) expect(button.className).toContain("bg-fill-2");
  });

  it("只有一侧缺队色 → 该侧中性、另一侧照上色（逐项独立降级）", () => {
    renderCard(<GameCard card={withOutcome(0, { accent: null })} />);

    expect(screen.getAllByTestId("team-accent-surface")).toHaveLength(1);
    expect(teamButtons().map((el) => el.style.getPropertyValue("--team-surface"))).toEqual([
      "",
      "#3e7fe0",
    ]);
  });
});

describe("GameCard — 队标（PRD D7）", () => {
  it("队标缺失 → 中性占位盘（不是破图），另一侧的真图不受牵连", () => {
    renderCard(<GameCard card={withOutcome(0, { logoUrl: null })} />);

    const article = screen.getByRole("article");
    expect(article.querySelectorAll("[data-testid='team-logo-placeholder']")).toHaveLength(1);
    expect([...article.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      "https://logos/faze.png",
    ]);
  });

  it("队标加载失败 → 就地换成中性占位盘", () => {
    renderCard(<GameCard card={gameCard()} />);

    const article = screen.getByRole("article");
    fireEvent.error(article.querySelectorAll("img")[0]!);
    expect(article.querySelectorAll("[data-testid='team-logo-placeholder']")).toHaveLength(1);
    expect(article.querySelectorAll("img")).toHaveLength(1);
  });
});
