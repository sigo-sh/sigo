import { createFileRoute, redirect } from "@tanstack/react-router";

import { isPredictionCategoryKey } from "@sigla/prediction/shell";

import {
  normalizePredictionSearchSort,
  normalizePredictionSearchStatus,
  normalizeQuery,
  optionalPredictionSearchSort,
  optionalPredictionSearchStatus,
} from "@/pages/prediction/browse/predictionSearch";

const SEO_STRINGS = {
  "en-US": {
    title: "Prediction | Sigla",
    desc: "Browse trending Polymarket prediction markets on Sigla. Trades settle in pUSD.",
  },
  "zh-CN": {
    title: "Prediction | Sigla",
    desc: "在 Sigla 浏览热门 Polymarket 预测市场，交易以 pUSD 结算。",
  },
  "zh-TW": {
    title: "預測市場 | Sigla",
    desc: "在 Sigla 瀏覽熱門 Polymarket 預測市場，交易以 pUSD 結算。",
  },
  "ja-JP": {
    title: "予測市場 | Sigla",
    desc: "Siglaで注目のPolymarket予測市場を閲覧できます。取引はpUSDで決済されます。",
  },
  "ko-KR": {
    title: "예측 시장 | Sigla",
    desc: "Sigla에서 인기 Polymarket 예측 시장을 둘러보세요. 거래는 pUSD로 결제됩니다.",
  },
  "es-LA": {
    title: "Mercados de predicción | Sigla",
    desc: "Explora mercados de predicción populares de Polymarket en Sigla. Las operaciones se liquidan en pUSD.",
  },
  "de-DE": {
    title: "Prognosemärkte | Sigla",
    desc: "Entdecke beliebte Polymarket Prognosemärkte auf Sigla. Trades werden in pUSD abgerechnet.",
  },
  "fr-FR": {
    title: "Marchés prédictifs | Sigla",
    desc: "Explorez les marchés prédictifs Polymarket populaires sur Sigla. Les transactions sont réglées en pUSD.",
  },
  "it-IT": {
    title: "Mercati di previsione | Sigla",
    desc: "Esplora su Sigla i mercati di previsione Polymarket più popolari. Le operazioni vengono regolate in pUSD.",
  },
  "pt-PT": {
    title: "Mercados de previsão | Sigla",
    desc: "Explore na Sigla os mercados de previsão populares da Polymarket. As negociações são liquidadas em pUSD.",
  },
  "tr-TR": {
    title: "Tahmin piyasaları | Sigla",
    desc: "Sigla'te popüler Polymarket tahmin piyasalarını keşfedin. İşlemler pUSD ile kapatılır.",
  },
  "ru-RU": {
    title: "Рынки прогнозов | Sigla",
    desc: "Просматривайте популярные рынки прогнозов Polymarket на Sigla. Расчёты по сделкам проводятся в pUSD.",
  },
  "fil-PH": {
    title: "Mga prediction market | Sigla",
    desc: "Tingnan ang mga trending prediction market ng Polymarket sa Sigla. Sine-settle ang mga trade sa pUSD.",
  },
  "th-TH": {
    title: "ตลาดคาดการณ์ | Sigla",
    desc: "สำรวจตลาดคาดการณ์ยอดนิยมของ Polymarket บน Sigla การเทรดชำระด้วย pUSD",
  },
  "vi-VN": {
    title: "Thị trường dự đoán | Sigla",
    desc: "Khám phá các thị trường dự đoán Polymarket nổi bật trên Sigla. Giao dịch được thanh toán bằng pUSD.",
  },
  "id-ID": {
    title: "Pasar prediksi | Sigla",
    desc: "Jelajahi pasar prediksi Polymarket yang sedang populer di Sigla. Trading diselesaikan dalam pUSD.",
  },
  "ms-MY": {
    title: "Pasaran ramalan | Sigla",
    desc: "Terokai pasaran ramalan Polymarket yang popular di Sigla. Dagangan diselesaikan dalam pUSD.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

interface PredictionIndexSearch {
  /** 搜索词（ticket 03：搜索态收进 URL ⇒ 可分享 / 刷新保留）；`undefined` = 未搜索。 */
  readonly q: string | undefined;
  /**
   * 🔁 **legacy 迁移桥**（ADR-B）：分类已从 `?category=` 迁到 path（ticket 04）。旧深链
   * `?category=<slug>` 仍解析在此，仅用于 `beforeLoad` 重定向到 `/prediction/<slug>`，线上旧链接不 404。
   */
  readonly category: string | undefined;
  readonly sort?: ReturnType<typeof normalizePredictionSearchSort> | undefined;
  readonly status?: ReturnType<typeof normalizePredictionSearchStatus> | undefined;
}

export const Route = createFileRoute("/$locale/prediction")({
  validateSearch: (search): PredictionIndexSearch => ({
    q: normalizeQuery(search["q"]),
    category: typeof search["category"] === "string" ? search["category"] : undefined,
    sort: optionalPredictionSearchSort(normalizePredictionSearchSort(search["sort"])),
    status: optionalPredictionSearchStatus(normalizePredictionSearchStatus(search["status"])),
  }),
  // 旧 `?category=<known>` → 302 到 path `/prediction/<known>`（ADR-B 迁移兜底；未知 category 落 Trending）。
  beforeLoad: ({ params, search }) => {
    if (search.category !== undefined && isPredictionCategoryKey(search.category)) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
      throw redirect({
        to: "/$locale/prediction/$category",
        params: { locale: params.locale, category: search.category },
        search: {
          q: search.q,
          type: undefined,
          sort: optionalPredictionSearchSort(search.sort),
          status: optionalPredictionSearchStatus(search.status),
        },
      });
    }
  },
  head: ({ params }) => {
    const s = seoFor(params.locale);
    return {
      meta: [
        { title: s.title },
        { name: "description", content: s.desc },
        { property: "og:title", content: s.title },
        { name: "twitter:title", content: s.title },
      ],
    };
  },
});
