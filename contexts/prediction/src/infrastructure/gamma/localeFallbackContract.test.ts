/**
 * 上游 Prediction 内容的 **locale 契约**（SIGLA-358）：请求语言怎么传上去、翻译缺一半时
 * 复原出的领域态长什么样。
 *
 * 三层各钉一段：
 *   · **取数层**（`fetchTrendingSurface`）——landing / 浏览面给的 locale 必须原样到达上游查询串，
 *     且**只在上游真有这门语言时**才带（zh-TW / fil-PH 无上游版本，不许借用别的语言）。
 *   · **ACL**（`mapGammaEvent`）——三种本地化形态（全译 / 半译 / 未译）都必须复原出**完整** event，
 *     字段各自是什么语言就留什么语言；identity 一律不随 locale 漂。
 *   · **canonical side**（`annotateCanonicalOutcomes` + ACL，SIGLA-564）——上游连 `outcomes` 这个
 *     **判别式**也一起本地化，三组侧别（Yes/No、Up/Down、Over/Under）必须靠英文基线 join 站住，
 *     且这个结论要**跨过 BFF 线格式**（壳会再跑一次 `mapGammaEvent` 复原）。
 *
 * 夹具是实测录制，判官与录制口径见 `__fixtures__/localizedEvents.ts` 顶注。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { projectEventDetail } from "../../domain/calculators/market/eventDetail";
import { projectPredictionCard } from "../../domain/calculators/market/predictionCard";
import {
  BTC_UPDOWN_EVENT_EN,
  BTC_UPDOWN_EVENT_ZH_LOCALIZED,
  EPL_EVENT_EN,
  EPL_EVENT_TH_NOT_LOCALIZED,
  EPL_EVENT_ZH_PARTIALLY_LOCALIZED,
  FED_EVENT_DE_FULLY_LOCALIZED,
  FED_EVENT_EN,
  FED_EVENT_ZH_FULLY_LOCALIZED,
  MERZ_BINARY_EVENT_EN,
  MERZ_BINARY_EVENT_ZH_LOCALIZED,
  MLB_TOTALS_EVENT_EN,
  MLB_TOTALS_EVENT_HYPOTHETICALLY_LOCALIZED,
} from "./__fixtures__/localizedEvents";
import { annotateCanonicalOutcomes } from "./fetch/canonicalOutcomes";
import { shapeEventDto } from "./fetch/fetchFacetSurface";
import { fetchTrendingSurface } from "./fetch/fetchTrendingSurface";
import type { GammaEventDto } from "./map/gammaDto";
import { mapGammaEvent } from "./map/mapGammaEvent";

/** 记录被打的上游 URL，两发都回空池（本文件量的是查询串与 ACL，不是池子内容）。 */
function stubGamma(): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      urls.push(typeof input === "string" ? input : input.url);
      return Promise.resolve(
        new Response(JSON.stringify({ events: [], next_cursor: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

/**
 * 把英文基线录制挂成上游 `GET /events?id=…` 的应答 —— canonical side join 唯一会打的那一发。
 *
 * 回的是**按请求 id 过滤**后的子集（不是无脑整份）：join 只按 `conditionId` 认，喂它一份没被过滤的
 * 池子会让「id 传错了」这类错法照样绿。
 */
function stubEnglishBaseline(baseline: readonly GammaEventDto[]): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      urls.push(url);
      const ids = new Set(new URL(url).searchParams.getAll("id"));
      return Promise.resolve(
        new Response(JSON.stringify(baseline.filter((e) => ids.has(e.id))), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

/** 走**真实链路**复原领域态：取数层贴英文基线 → ACL 裁定 side（别在测试里手搓 `canonicalOutcomes`）。 */
async function mapWithCanonicalSides(dto: GammaEventDto, locale: "zh" | "de") {
  const [annotated] = await annotateCanonicalOutcomes([dto], locale);
  return mapGammaEvent(annotated!)!;
}

afterEach(() => vi.unstubAllGlobals());

describe("locale 透传 —— 请求语言到达上游查询串", () => {
  it("Sigla locale → Gamma locale，且**两发上游都带**（精选层与成交量层不许一边带一边不带）", async () => {
    const urls = stubGamma();
    await fetchTrendingSurface("zh-CN");

    // 两层是并行发的，到达序不承诺 ⇒ 按 `order` 认，不按下标。
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      expect(new URL(url).searchParams.get("locale"), url).toBe("zh");
    }
  });

  it("🔴 上游没有这门语言时**不带 locale**，绝不借用邻近语言", async () => {
    // zh-TW / fil-PH 是 Sigla 的 Supported Locale，但 Gamma 没有对应版本。借 `zh` 顶替
    // 会让繁中用户拿到简体正文——那比英文更糟（看起来像翻译好了，其实是另一门语言）。
    for (const locale of ["zh-TW", "fil-PH", "xx-YY", undefined]) {
      vi.unstubAllGlobals();
      const urls = stubGamma();
      await fetchTrendingSurface(locale);
      // 🔴 先断真的发出去了：只在 `for (url of urls)` 里断言的话，一旦 stub 抓不到请求
      // （比如 ky 换成非全局 fetch），空数组会让循环体一次都不跑，测试照样绿。
      expect(urls, String(locale)).toHaveLength(2);
      for (const url of urls) expect(new URL(url).searchParams.has("locale"), url).toBe(false);
    }
  });
});

describe("ACL —— 本地化三态都复原出完整 event（SIGLA-358）", () => {
  it("① 完整本地化：译过的字段逐字保留，不被英文覆盖", () => {
    const zh = mapGammaEvent(FED_EVENT_ZH_FULLY_LOCALIZED)!;
    const en = mapGammaEvent(FED_EVENT_EN)!;

    expect(zh).not.toBeNull();
    expect(zh.title).toBe("美联储9月份的决定？");
    expect(zh.title).not.toBe(en.title);
    // 腿级展示字段同样是中文（`groupItemTitle` 是多腿卡上唯一的腿名）。
    expect(zh.markets.map((m) => m.groupItemTitle)).toEqual([
      "下调50个基点以上",
      "降息25个基点",
      "不变",
    ]);
  });

  /**
   * 🔴🔴 **本条曾是「钉缺陷现状」的钉桩，SIGLA-564 修好后改成了正向断言**（票面明令：改，不许删）。
   *
   * `locale=zh` 把 **`outcomes` 这个判别式**也译了（`["是","否"]`）。修法是判别侧与展示标签分家：
   * 取数层按 `conditionId` join 英文基线 → `canonicalOutcomes` → ACL 裁定 `OutcomeToken.side`，
   * `label` 仍是上游原文。∴ zh 下也该有 `chance`、也该投影出与英文同 `kind` 的卡片。
   */
  it("🔴 上游把 `outcomes` 判别式也本地化 ⇒ 英文基线 join 之后 Yes/No 语义照旧成立", async () => {
    const urls = stubEnglishBaseline([FED_EVENT_EN]);
    const zh = await mapWithCanonicalSides(FED_EVENT_ZH_FULLY_LOCALIZED, "zh");
    const en = mapGammaEvent(FED_EVENT_EN)!;

    // 打的正是英文基线那一发（不带 locale，按 event id 取）。
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]!).searchParams.getAll("id")).toEqual([FED_EVENT_EN.id]);
    expect(new URL(urls[0]!).searchParams.has("locale")).toBe(false);

    // 🔴 `label` 仍是上游原文——**不许**被归一化回英文（方案 A 已否）。
    expect(zh.markets[0]!.tokens.map((t) => t.label)).toEqual(["是", "否"]);
    expect(en.markets[0]!.tokens.map((t) => t.label)).toEqual(["Yes", "No"]);
    // 判别式与两侧 token 靠 canonical side 站住。
    expect(zh.markets[0]!.isYesNo).toBe(true);
    expect(zh.markets[0]!.tokens.map((t) => t.side)).toEqual(["yes", "no"]);
    expect(zh.markets[0]!.yesToken!.clobTokenId).toBe(en.markets[0]!.yesToken!.clobTokenId);
    expect(zh.markets[0]!.chance?.toFixed()).toBe("0.0015");
    expect(en.markets[0]!.chance?.toFixed()).toBe("0.0015");
    // 真正致命的那个后果没了：卡片与英文同 kind、有概率。
    expect(projectPredictionCard(zh)?.kind).toBe("multi");
    expect(projectPredictionCard(en)?.kind).toBe("multi");
    // 对照组：`outcomes` 没被翻译的赛事盘照旧投影得出（且**一发基线都不打**——它自己就是英文）。
    const eplUrls = stubEnglishBaseline([EPL_EVENT_EN]);
    const epl = await mapWithCanonicalSides(EPL_EVENT_ZH_PARTIALLY_LOCALIZED, "zh");
    expect(eplUrls).toEqual([]);
    expect(projectPredictionCard(epl)).not.toBeNull();
  });

  it("🔴 被本地化的**不只是中文**：de 下同一条 event 也得投影出来", async () => {
    stubEnglishBaseline([FED_EVENT_EN]);
    const de = await mapWithCanonicalSides(FED_EVENT_DE_FULLY_LOCALIZED, "de");

    expect(de.markets[0]!.tokens.map((t) => t.label)).toEqual(["Ja", "Nein"]);
    expect(de.markets.map((m) => m.isYesNo)).toEqual([true, true, true]);
    expect(projectPredictionCard(de)?.kind).toBe("multi");
    // 价格取的是**德语那一发自己的**行情（join 只补侧别，不搬英文的数）。
    expect(de.markets[2]!.chance?.toFixed()).toBe("0.475");
  });

  it("🔴 `Up`/`Down` 同组：label 被译成 `涨/跌`，两侧 token 仍取得到", async () => {
    stubEnglishBaseline([BTC_UPDOWN_EVENT_EN]);
    const zh = await mapWithCanonicalSides(BTC_UPDOWN_EVENT_ZH_LOCALIZED, "zh");
    const en = mapGammaEvent(BTC_UPDOWN_EVENT_EN)!;

    expect(zh.markets[0]!.tokens.map((t) => t.label)).toEqual(["涨", "跌"]);
    expect(zh.markets[0]!.isUpDown).toBe(true);
    expect(zh.markets[0]!.upToken!.clobTokenId).toBe(en.markets[0]!.upToken!.clobTokenId);
    expect(zh.markets[0]!.downToken!.clobTokenId).toBe(en.markets[0]!.downToken!.clobTokenId);
    expect(zh.markets[0]!.upToken!.price.toFixed()).toBe("0.68");
  });

  it("🔴 `Over`/`Under` 同组：今天上游没译，译了也得站住（夹具为构造，见其注释）", async () => {
    // 先钉对照组：真录制里 `Over`/`Under` **没被译** ⇒ 这一态今天连基线都不必打。
    const untranslatedUrls = stubEnglishBaseline([MLB_TOTALS_EVENT_EN]);
    const real = await mapWithCanonicalSides(MLB_TOTALS_EVENT_EN, "zh");
    expect(untranslatedUrls).toEqual([]);
    expect(real.markets[0]!.isOverUnder).toBe(true);

    stubEnglishBaseline([MLB_TOTALS_EVENT_EN]);
    const localized = await mapWithCanonicalSides(MLB_TOTALS_EVENT_HYPOTHETICALLY_LOCALIZED, "zh");
    expect(localized.markets[0]!.tokens.map((t) => t.label)).toEqual(["大", "小"]);
    expect(localized.markets[0]!.isOverUnder).toBe(true);
    expect(localized.markets[0]!.overToken!.clobTokenId).toBe(
      real.markets[0]!.overToken!.clobTokenId,
    );
    expect(localized.markets[0]!.underToken!.price.toFixed()).toBe("0.74");
  });

  it("🔴 二元盘详情页：被译的 locale 下 Yes/No 行与两侧价照常渲染", async () => {
    stubEnglishBaseline([MERZ_BINARY_EVENT_EN]);
    const zh = await mapWithCanonicalSides(MERZ_BINARY_EVENT_ZH_LOCALIZED, "zh");
    const en = mapGammaEvent(MERZ_BINARY_EVENT_EN)!;

    expect(zh.kind).toBe("binary");
    const zhRows = projectEventDetail(zh)!.outcomes;
    const enRows = projectEventDetail(en)!.outcomes;
    expect(zhRows).toHaveLength(1);
    // 两侧价都在，且与英文那份逐字相同（join 只补侧别，不搬英文的数）。
    expect(zhRows[0]!.yes.price.toFixed()).toBe("0.165");
    expect(zhRows[0]!.no.price.toFixed()).toBe("0.835");
    expect(zhRows[0]!.yes.tokenId).toBe(enRows[0]!.yes.tokenId);
    expect(zhRows[0]!.no.tokenId).toBe(enRows[0]!.no.tokenId);
    // 行名与两侧 label 走上游原文（本地化的就是本地化的）。
    expect(zhRows[0]!.label).toBe("是");
    expect([zhRows[0]!.yes.label, zhRows[0]!.no.label]).toEqual(["是", "否"]);
  });

  /**
   * 🔴 **本票最容易漏的那一格**：BFF 只裁字段、回的仍是 Gamma 形状，**壳侧会再跑一次 `mapGammaEvent`**
   * ⇒ canonical side 漏在线格式外面时，服务端算对了、客户端复原时又退回按本地化 label 判，bug 原地
   * 复活。`EventWireGate` / `MarketWireGate` 只管「DTO 长了字段而 shape 没跟上」，**漏带这一格没有
   * 编译闸**，只能靠本条钉。
   */
  it("🔴 canonical side 跨得过 BFF 线格式：裁完再复原，判别式与直吃上游 DTO 一致", async () => {
    stubEnglishBaseline([FED_EVENT_EN]);
    const [annotated] = await annotateCanonicalOutcomes([FED_EVENT_ZH_FULLY_LOCALIZED], "zh");
    const direct = mapGammaEvent(annotated!)!;
    const throughWire = mapGammaEvent(shapeEventDto(annotated!))!;

    expect(throughWire.kind).toBe(direct.kind);
    expect(throughWire.markets.map((m) => m.isYesNo)).toEqual(direct.markets.map((m) => m.isYesNo));
    expect(throughWire.markets.flatMap((m) => m.tokens.map((t) => t.side))).toEqual(
      direct.markets.flatMap((m) => m.tokens.map((t) => t.side)),
    );
    expect(throughWire.markets.map((m) => m.yesToken?.clobTokenId)).toEqual(
      direct.markets.map((m) => m.yesToken?.clobTokenId),
    );
    // label 照旧是上游原文，线格式没把它换成英文。
    expect(throughWire.markets[0]!.tokens.map((t) => t.label)).toEqual(["是", "否"]);
  });

  it("② 部分本地化：**上游录制**证明逐字段回退，ACL 如实透传且 event 一条不丢", () => {
    // 第一半断的是**录制的上游契约本身**（夹具 vs 夹具）——这才是「逐字段回退」的证据所在，
    // 我们这边没有第二份英文可回退，回退发生在上游。夹具哪天被重新录制成别的形态，这里先红。
    expect(EPL_EVENT_ZH_PARTIALLY_LOCALIZED.title).not.toBe(EPL_EVENT_EN.title);
    expect(EPL_EVENT_ZH_PARTIALLY_LOCALIZED.markets.map((m) => m.question)).toEqual(
      EPL_EVENT_EN.markets.map((m) => m.question),
    );
    expect(EPL_EVENT_ZH_PARTIALLY_LOCALIZED.markets.map((m) => m.groupItemTitle)).toEqual(
      EPL_EVENT_EN.markets.map((m) => m.groupItemTitle),
    );

    // 第二半断 ACL：混合语言原样复原，半译**不许**让整条 event 消失
    // ——它是三种形态里最常见的一种（zh 7/100、th 88/100 未译标题）。
    const zh = mapGammaEvent(EPL_EVENT_ZH_PARTIALLY_LOCALIZED)!;
    const en = mapGammaEvent(EPL_EVENT_EN)!;
    expect(zh).not.toBeNull();
    expect(zh.title).toBe("埃弗顿足球俱乐部与曼联足球俱乐部的比赛");
    expect(zh.markets.map((m) => m.groupItemTitle)).toEqual([
      "Everton FC",
      "Draw (Everton FC vs. Manchester United FC)",
      "Manchester United FC",
    ]);
    expect(zh.markets).toHaveLength(en.markets.length);
  });

  it("③ 完全无本地化内容：上游整条发英文原文，event 照样返回（不是 404、不是空字段）", () => {
    // 同 ②：先断录制本身——th 这一发**一个字段都没译**，逐字与英文基线相同。
    expect(EPL_EVENT_TH_NOT_LOCALIZED.title).toBe(EPL_EVENT_EN.title);
    expect(EPL_EVENT_TH_NOT_LOCALIZED.markets.map((m) => m.question)).toEqual(
      EPL_EVENT_EN.markets.map((m) => m.question),
    );
    // 关键是**没有**退化成空串 / null / 少发 event —— 那才是上游可能选的另一种回退形态。
    expect((EPL_EVENT_TH_NOT_LOCALIZED.title ?? "").trim()).not.toBe("");

    const th = mapGammaEvent(EPL_EVENT_TH_NOT_LOCALIZED)!;
    expect(th).not.toBeNull();
    expect(th).toStrictEqual(mapGammaEvent(EPL_EVENT_EN)!);
  });

  it("🔴 event identity 与行情数字不随 locale 漂（否则同一事件在两种语言下是两条）", () => {
    const en = mapGammaEvent(EPL_EVENT_EN)!;
    for (const dto of [EPL_EVENT_ZH_PARTIALLY_LOCALIZED, EPL_EVENT_TH_NOT_LOCALIZED]) {
      const localized = mapGammaEvent(dto)!;
      expect(localized.id).toBe(en.id);
      expect(localized.slug).toBe(en.slug);
      expect(localized.imageUrl).toBe(en.imageUrl);
      expect(localized.volume24hr.toFixed()).toBe(en.volume24hr.toFixed());
      expect(localized.markets.map((m) => m.conditionId)).toEqual(
        en.markets.map((m) => m.conditionId),
      );
      expect(localized.markets.flatMap((m) => m.tokens.map((t) => t.clobTokenId))).toEqual(
        en.markets.flatMap((m) => m.tokens.map((t) => t.clobTokenId)),
      );
    }
  });

  it("🔴 本地化字段回来是空串 / 纯空白 ⇒ 该字段视为**不可用**，但 event 不丢", () => {
    // 实测 100 event × 2 locale 里一次没出现过（上游自己兜英文），但那是**观测不是契约**
    // ——上游哪天真发个空串，正确的降级是「这一格没有」，绝不是把整条 event 从网格里抹掉。
    const blank: GammaEventDto = {
      ...EPL_EVENT_ZH_PARTIALLY_LOCALIZED,
      title: "   ",
      image: "",
      icon: "",
    };
    const mapped = mapGammaEvent(blank);

    expect(mapped).not.toBeNull();
    expect(mapped!.title).toBe("");
    expect(mapped!.imageUrl).toBeNull();
    // 掉的只是那两格：腿、token、金额一个不少。
    expect(mapped!.markets).toHaveLength(EPL_EVENT_EN.markets!.length);
  });
});
