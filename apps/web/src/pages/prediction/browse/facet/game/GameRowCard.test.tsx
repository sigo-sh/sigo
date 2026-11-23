// @vitest-environment jsdom
/**
 * GameRowCard 的**结构闸**（PRD D1/D5/D6/D8，票 02）。
 *
 * 🔴 这里**测不了布局**：jsdom 不做布局（`clientHeight` 恒 0、`@container` 恒不生效）⇒ 列宽 / 行高 /
 * 逐档丢列那些断言在这一层是恒绿的空断言，它们只能长在 Playwright。这一层守的是**元素在场与缺席 +
 * 链接目的地 + 收藏星的可及态**。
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

import { GameRowCard } from "./GameRowCard";

/** `$locale`/`$eventSlug` 占位 → 真值（够验「一行的链接同一目的地」）。 */
function href(to: string, params: Record<string, string>): string {
  return to.replace(/\$(\w+)/g, (_, key: string) => params[key] ?? "");
}

/** 只替掉要 router context 的两件；`isLiveGame` 等纯计算走真身。 */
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
 * WS 实时价的桩：**逐 token 可控**——两格各订自己那条，桩也必须按 token 分叉，否则「把第一格的实时价
 * 广播给两格」这类错接线在这一层恒绿。空 = 未到价（冷启动）。收藏星走**真 store**（那条断言测的正是
 * 「星的按下态跟着 store 翻」，桩掉就没有可测的东西了）。
 */
const livePrices = new Map<string, string>();

/** 默认 = 正在进行、比分 1-0 的第 2 局 CS2 比赛（两侧逐项取值不同）。 */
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
    finished: false,
    startTimeIso: "2020-01-01T00:00:00Z",
    outcomes: [
      {
        title: "NAVI",
        tokenId: "t-navi",
        chance: new BigNumber(0.62),
        cents: new BigNumber(62),
        logoUrl: "https://logos/navi.png",
        accent: {
          surface: "#107040",
          textLight: "oklch(0.4812 0.1135 154.80)",
          textDark: "oklch(0.6800 0.1135 154.80)",
        },
        score: "1",
        record: "12-5",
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
    // 三档齐全的形态（电竞实测：SPREAD 列吃 `map_handicap`、TOTAL 列吃 `totals`）——
    // 每格的价逐个不同，「把一格的价广播给六格」这类错接线才有可判的期望值。
    spread: [
      {
        tokenId: "t-navi-sp",
        title: "NAVI",
        line: new BigNumber(-1.5),
        chance: new BigNumber(0.41),
        cents: new BigNumber(41),
      },
      {
        tokenId: "t-faze-sp",
        title: "FaZe",
        line: new BigNumber(1.5),
        chance: new BigNumber(0.59),
        cents: new BigNumber(59),
      },
    ],
    total: [
      {
        tokenId: "t-over",
        side: "over",
        line: new BigNumber(2.5),
        chance: new BigNumber(0.43),
        cents: new BigNumber(43),
      },
      {
        tokenId: "t-under",
        side: "under",
        line: new BigNumber(2.5),
        chance: new BigNumber(0.57),
        cents: new BigNumber(57),
      },
    ],
    // 两向盘（电竞/北美体育）恒无平局侧；三向那支的夹具在下面的 soccerCard
    draw: null,
    gameNumber: 2,
    leagueSlug: "counter-strike-2",
    ...overrides,
  };
}

/** 三向盘的行（足球）：两队 tuple 不变，多一个 `draw`（无队标、无队色、无比分）。 */
function soccerCard(overrides: Partial<GamePredictionCardView> = {}): GamePredictionCardView {
  return gameCard({
    slug: "soccer-iwaki-vs-kofu",
    draw: {
      tokenId: "t-draw",
      chance: new BigNumber(0.2405),
      cents: new BigNumber(24.05),
    },
    ...overrides,
  });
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

/** 每次渲染一份假 prediction runtime（`livePrices` 共享）；rerender 同位置复用已建 registry。 */
const withRuntime = (node: ReactElement) => (
  <RuntimeRegistryProvider
    create={() => [
      bindRuntime(predictionRuntimeSlot, createTestPredictionRuntime({ livePrices }).runtime),
    ]}
  >
    <I18nProvider i18n={i18n}>{node}</I18nProvider>
  </RuntimeRegistryProvider>
);

function renderRow(node: ReactElement) {
  i18n.load("en", {});
  i18n.activate("en");
  return render(withRuntime(node));
}

afterEach(() => {
  cleanup();
  livePrices.clear();
  localStorage.clear();
});

describe("GameRowCard — 一行的可点元素（PRD D8）", () => {
  it("左块 + 六个赔率格 = **7 个链接**，同一个 href，且 DOM 里没有 `<a>` 嵌 `<a>`", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(7);
    expect(new Set(links.map((el) => el.getAttribute("href")))).toEqual(
      new Set(["/en-US/prediction/markets/cs2-navi-vs-faze"]),
    );
    expect(screen.getByRole("article").querySelectorAll("a a")).toHaveLength(0);
  });

  it("六格各带 `aria-label`（含档名 + 选项 + 价）——不带的话读屏只会念出六个「链接」", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    // 左块那个链接没有 aria-label（它的可及名来自队名/比分文本），故只数六个赔率格
    const labelled = screen
      .getAllByRole("link")
      .map((el) => el.getAttribute("aria-label"))
      .filter((label): label is string => label !== null);
    expect(labelled).toEqual([
      "Moneyline NAVI, 62¢",
      "Moneyline FaZe, 38¢",
      "Spread NAVI -1.5, 41¢",
      "Spread FaZe +1.5, 59¢",
      "Total Over 2.5, 43¢",
      "Total Under 2.5, 57¢",
    ]);
  });

  it("**另起 testid**：不复用网格方卡那套定高外壳约定（两份渲染器有意共存，PRD A2）", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    expect(screen.getByTestId("game-row-card")).toBeDefined();
    expect(screen.queryByTestId("prediction-card")).toBeNull();
  });

  it("⛔ 不印 Combo / Order Book / alt-lines 展开钮：行上的按钮只有收藏星一个（PRD D6/D7）", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.getAttribute("data-testid")).toBe("prediction-favorite");
  });
});

describe("GameRowCard — 收藏星（PRD D6）", () => {
  it("在场，且 `aria-pressed` 随 store 翻面", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    const star = screen.getByTestId("prediction-favorite");
    expect(star.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(star);
    expect(screen.getByTestId("prediction-favorite").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByTestId("prediction-favorite"));
    expect(screen.getByTestId("prediction-favorite").getAttribute("aria-pressed")).toBe("false");
  });
});

/**
 * 六格的价按渲染序取；带顺序 ⇒ 任意两格接反照样红。
 *
 * 🔴 **逐格取、不对整行 textContent 跑正则**：让分格的标签以线值结尾（`NAVI -1.5`），与紧跟的
 * `41¢` 连起来会被读成 `541¢`。
 */
function priceCells(): string[] {
  return screen.getAllByTestId("odds-cell-price").map((el) => el.textContent ?? "");
}

describe("GameRowCard — ML 两格印队短名 + 价（接实时价）", () => {
  it("未到价（冷启动）→ 回落 REST 快照", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    expect(priceCells()).toEqual(["62¢", "38¢", "41¢", "59¢", "43¢", "57¢"]);
  });

  it("只有一侧到价 → 该格走实时、其余仍是快照（逐 token 订阅，不是一侧广播全行）", async () => {
    livePrices.set("t-navi", "0.71");
    renderRow(<GameRowCard card={gameCard()} />);

    // 两数之和 ≠ 100¢ 是**有意的**：两侧各有各的 book，不取补数
    await waitFor(() => {
      expect(priceCells()).toEqual(["71¢", "38¢", "41¢", "59¢", "43¢", "57¢"]);
    });
  });

  it("格上印的是队短名（价之外没有别的串）", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    // 锚定整串 ⇒「格上除了队短名与价还印了别的」立刻红（遮罩层 `aria-hidden` 不进可及名）
    const cells = screen.getAllByRole("link").filter((el) => el.getAttribute("aria-label"));
    expect(cells.slice(0, 2).map((el) => el.textContent)).toEqual(["NAVI62¢", "FaZe38¢"]);
  });

  it("队色进 CSS 变量、缺色那侧整格中性（判定与钳制在 domain，这里只验接线）", () => {
    renderRow(<GameRowCard card={withOutcome(0, { accent: null })} />);

    const mlCells = screen
      .getAllByRole("link")
      .filter((el) => el.getAttribute("aria-label")?.startsWith("Moneyline"));
    expect(mlCells.map((el) => el.style.getPropertyValue("--team-surface"))).toEqual([
      "",
      "#3e7fe0",
    ]);
    // 队色遮罩只有 ML 那一列有（SPREAD / TOTAL 是稿里的 quiet 档，不上队色）
    expect(screen.getAllByTestId("team-accent-surface")).toHaveLength(1);
  });
});

describe("GameRowCard — SPREAD / TOTAL 两列（票 03）", () => {
  it("让分格印「队短名 + **带符号**线值」（主线换侧时标签自明）", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    const spreadCells = screen
      .getAllByRole("link")
      .filter((el) => el.getAttribute("aria-label")?.startsWith("Spread"));
    expect(spreadCells.map((el) => el.textContent)).toEqual(["NAVI -1.541¢", "FaZe +1.559¢"]);
  });

  it("大小分格印整格串 `O {line}` / `U {line}`", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    const totalCells = screen
      .getAllByRole("link")
      .filter((el) => el.getAttribute("aria-label")?.startsWith("Total"));
    expect(totalCells.map((el) => el.textContent)).toEqual(["O 2.543¢", "U 2.557¢"]);
  });

  it("🔴 缺档 → 那两格印 `—` 且**不是链接**（链接数逐档减 2，列仍在）", () => {
    renderRow(<GameRowCard card={gameCard({ spread: null })} />);
    expect(screen.getAllByRole("link")).toHaveLength(5);
    expect(screen.getByRole("article").textContent).toContain("—");

    cleanup();
    // 只有 moneyline 的行（NFL 实测 29/30 行就是这个形态）：左块 + 两个 ML 格 = 3 个链接
    renderRow(<GameRowCard card={gameCard({ spread: null, total: null })} />);
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(
      screen.getAllByRole("link").filter((el) => el.getAttribute("aria-label")?.startsWith("O")),
    ).toHaveLength(0);
  });
});

/**
 * 三档**全部**接实时价（票 07）。ML 两格早就接着（票 02），本块守的是 SPREAD / TOTAL 那四格
 * 也各订各的 token——以及「主线换线不出现价格空窗」那条。
 */
describe("GameRowCard — SPREAD / TOTAL 接实时价（票 07）", () => {
  it("四格各订**自己**那条 token（一格到价不会广播给同列另一格，也不串到别的档）", async () => {
    livePrices.set("t-navi-sp", "0.33");
    livePrices.set("t-under", "0.64");
    renderRow(<GameRowCard card={gameCard()} />);

    await waitFor(() => {
      expect(priceCells()).toEqual(["62¢", "38¢", "33¢", "59¢", "43¢", "64¢"]);
    });
  });

  it("🔴 一侧到价、另一侧未到 → 另一侧仍印快照，**不取补数**（同档两侧各有各的 book）", async () => {
    livePrices.set("t-over", "0.7");
    renderRow(<GameRowCard card={gameCard()} />);

    // 30¢ = 100 − 70 那种补数写法在这里会红；未到价的那格就该是它自己那发快照的 57¢
    await waitFor(() => {
      expect(priceCells().slice(4)).toEqual(["70¢", "57¢"]);
    });
  });

  it("🔴 主线换线瞬间**零价格空窗**：新线未到实时价 ⇒ 印同一发的快照价，不是 `—` 也不是旧线的价", async () => {
    livePrices.set("t-navi-sp", "0.33");
    const { rerender } = renderRow(<GameRowCard card={gameCard()} />);
    await waitFor(() => {
      expect(priceCells()[2]).toBe("33¢");
    });

    // 换线 = 新一发 payload 里主线换了 market ⇒ token 与快照价同时换（domain 纯函数重算）
    const switched = gameCard({
      spread: [
        {
          tokenId: "t-navi-sp-2",
          title: "NAVI",
          line: new BigNumber(-2.5),
          chance: new BigNumber(0.27),
          cents: new BigNumber(27),
        },
        {
          tokenId: "t-faze-sp-2",
          title: "FaZe",
          line: new BigNumber(2.5),
          chance: new BigNumber(0.73),
          cents: new BigNumber(73),
        },
      ],
    });
    rerender(withRuntime(<GameRowCard card={switched} />));

    await waitFor(() => {
      expect(priceCells().slice(2, 4)).toEqual(["27¢", "73¢"]);
    });
  });
});

/**
 * 三向盘（足球 Draw，票 04）。**布局那半条（30px 格 / 两格上下分居）在这一层测不了**（jsdom 不做布局）
 * ⇒ 那条闸在 `prediction-sports-row.spec.ts`；这里守的是「格数 / 次序 / 中性 / 价 / 链接」。
 */
describe("GameRowCard — 三向盘的 Draw 格（票 04）", () => {
  /** ML 列的格（按渲染序）。 */
  function moneylineCells(): HTMLElement[] {
    return screen
      .getAllByRole("link")
      .filter((el) => el.getAttribute("aria-label")?.startsWith("Moneyline"));
  }

  it("ML 列出**三格**、`DRAW` **居中**（两队次序不变）", () => {
    renderRow(<GameRowCard card={soccerCard()} />);

    expect(moneylineCells().map((el) => el.textContent)).toEqual(["NAVI62¢", "Draw24¢", "FaZe38¢"]);
  });

  it("Draw 格**无队标、无队色**（队色遮罩只在两队那两格上）", () => {
    renderRow(<GameRowCard card={soccerCard()} />);

    expect(screen.getAllByTestId("team-accent-surface")).toHaveLength(2);
    // 队标只在左边两队行上（三格里没有第三个队标）
    expect(screen.getByRole("article").querySelectorAll("img")).toHaveLength(2);
  });

  it("Draw 格接实时价（未到价回落 REST 快照）", async () => {
    livePrices.set("t-draw", "0.31");
    renderRow(<GameRowCard card={soccerCard()} />);

    await waitFor(() => {
      expect(moneylineCells().map((el) => el.textContent)).toContain("Draw31¢");
    });
  });

  it("Draw 格带 `aria-label` + 链接同目的地（一行变 8 个链接）", () => {
    renderRow(<GameRowCard card={soccerCard()} />);

    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(8);
    expect(new Set(links.map((el) => el.getAttribute("href")))).toEqual(
      new Set(["/en-US/prediction/markets/soccer-iwaki-vs-kofu"]),
    );
    expect(moneylineCells().map((el) => el.getAttribute("aria-label"))).toEqual([
      "Moneyline NAVI, 62¢",
      "Moneyline Draw, 24¢",
      "Moneyline FaZe, 38¢",
    ]);
  });

  /** 🔴 补第三个 `—` 会让「缺档」与「这一档只有两侧」混成一件事，且行凭空高一格。 */
  it("SPREAD / TOTAL 仍各两格，**不补第三个 `—`**", () => {
    renderRow(<GameRowCard card={soccerCard()} />);

    const nonMoneyline = screen
      .getAllByRole("link")
      .filter((el) => /^(Spread|Total)/.test(el.getAttribute("aria-label") ?? ""));
    expect(nonMoneyline).toHaveLength(4);
    expect(screen.getByRole("article").textContent).not.toContain("—");
  });

  it("三向 + 缺档 → 那一列仍只印两个 `—`（缺档的判据与三向无关）", () => {
    renderRow(<GameRowCard card={soccerCard({ spread: null })} />);

    expect(screen.getAllByText("—")).toHaveLength(2);
  });
});

describe("GameRowCard — 队名行的战绩与比分", () => {
  it("战绩逐队独立：有的印、没有的那队整格不印（`0-0` 已在 domain 归成 null）", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    expect(screen.queryAllByTestId("team-record").map((el) => el.textContent)).toEqual(["12-5"]);
  });

  it("比分只在进行中印（那半条判据要 `now`，故只能在这一层测）", () => {
    renderRow(<GameRowCard card={gameCard()} />);
    expect(screen.queryAllByTestId("team-score").map((el) => el.textContent)).toEqual(["1", "0"]);

    cleanup();
    renderRow(
      <GameRowCard card={gameCard({ live: false, startTimeIso: "2099-03-04T15:30:00Z" })} />,
    );
    expect(screen.queryAllByTestId("team-score")).toEqual([]);
  });

  it("队标缺失 → 中性占位盘（不是破图），另一侧的真图不受牵连", () => {
    renderRow(<GameRowCard card={withOutcome(0, { logoUrl: null })} />);

    const article = screen.getByRole("article");
    expect(article.querySelectorAll("[data-testid='team-logo-placeholder']")).toHaveLength(1);
    expect([...article.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      "https://logos/faze.png",
    ]);
  });
});

describe("GameRowCard — meta 行（PRD D6）", () => {
  it("进行中 → 印赛程进度 + 联赛名 + 成交量，不印开赛时间", () => {
    renderRow(<GameRowCard card={gameCard()} />);

    const text = screen.getByRole("article").textContent ?? "";
    expect(text).toContain("GAME 2");
    expect(text).toContain("CS2"); // curated 字典的显示名，不是 `counter-strike-2`
    expect(text).not.toContain("counter-strike-2");
    expect(text).toContain("Vol.");
    expect(text).not.toContain("Jan 1");
  });

  it("未开打 → 印开赛时间，不印赛程进度", () => {
    renderRow(
      <GameRowCard card={gameCard({ live: false, startTimeIso: "2099-03-04T15:30:00Z" })} />,
    );

    const text = screen.getByRole("article").textContent ?? "";
    expect(text).toContain("Mar");
    expect(text).not.toContain("GAME 2");
    expect(text).not.toContain("LIVE");
  });

  it("字典缺该档 → 联赛那格整个不印，绝不回落成裸 slug", () => {
    renderRow(<GameRowCard card={gameCard({ leagueSlug: "wta-tour" })} />);

    expect(screen.getByRole("article").textContent).not.toContain("wta-tour");
  });
});
