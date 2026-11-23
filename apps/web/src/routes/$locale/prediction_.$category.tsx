import { createFileRoute, redirect } from "@tanstack/react-router";

import { isPredictionCategoryKey, type PredictionCategoryKey } from "@sigla/prediction/shell";

import {
  normalizePredictionSearchSort,
  normalizePredictionSearchStatus,
  normalizePredictionType,
  normalizeQuery,
  optionalPredictionSearchSort,
  optionalPredictionSearchStatus,
} from "@/pages/prediction/browse/predictionSearch";

const SEO_STRINGS = {
  "en-US": {
    title: "Prediction | Sigla",
    desc: "Browse Polymarket prediction markets by category on Sigla.",
  },
  "zh-CN": {
    title: "Prediction | Sigla",
    desc: "在 Sigla 按分类浏览 Polymarket 预测市场。",
  },
  "zh-TW": {
    title: "預測市場 | Sigla",
    desc: "在 Sigla 依分類瀏覽 Polymarket 預測市場。",
  },
  "ja-JP": {
    title: "予測市場 | Sigla",
    desc: "SiglaでPolymarket予測市場をカテゴリー別に閲覧できます。",
  },
  "ko-KR": {
    title: "예측 시장 | Sigla",
    desc: "Sigla에서 Polymarket 예측 시장을 카테고리별로 둘러보세요.",
  },
  "es-LA": {
    title: "Mercados de predicción | Sigla",
    desc: "Explora por categoría los mercados de predicción de Polymarket en Sigla.",
  },
  "de-DE": {
    title: "Prognosemärkte | Sigla",
    desc: "Entdecke Polymarket Prognosemärkte auf Sigla nach Kategorie.",
  },
  "fr-FR": {
    title: "Marchés prédictifs | Sigla",
    desc: "Explorez les marchés prédictifs Polymarket par catégorie sur Sigla.",
  },
  "it-IT": {
    title: "Mercati di previsione | Sigla",
    desc: "Esplora su Sigla i mercati di previsione Polymarket per categoria.",
  },
  "pt-PT": {
    title: "Mercados de previsão | Sigla",
    desc: "Explore os mercados de previsão da Polymarket por categoria na Sigla.",
  },
  "tr-TR": {
    title: "Tahmin piyasaları | Sigla",
    desc: "Sigla'teki Polymarket tahmin piyasalarını kategorilere göre keşfedin.",
  },
  "ru-RU": {
    title: "Рынки прогнозов | Sigla",
    desc: "Просматривайте рынки прогнозов Polymarket на Sigla по категориям.",
  },
  "fil-PH": {
    title: "Mga prediction market | Sigla",
    desc: "Tingnan ayon sa kategorya ang mga prediction market ng Polymarket sa Sigla.",
  },
  "th-TH": {
    title: "ตลาดคาดการณ์ | Sigla",
    desc: "สำรวจตลาดคาดการณ์ของ Polymarket ตามหมวดหมู่บน Sigla",
  },
  "vi-VN": {
    title: "Thị trường dự đoán | Sigla",
    desc: "Khám phá các thị trường dự đoán Polymarket theo danh mục trên Sigla.",
  },
  "id-ID": {
    title: "Pasar prediksi | Sigla",
    desc: "Jelajahi pasar prediksi Polymarket berdasarkan kategori di Sigla.",
  },
  "ms-MY": {
    title: "Pasaran ramalan | Sigla",
    desc: "Terokai pasaran ramalan Polymarket mengikut kategori di Sigla.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

interface PredictionCategorySearch {
  /** 搜索词（分类内搜索）。 */
  readonly q: string | undefined;
  /** 市场类型 pill 的正交第二维过滤（ticket 06，crypto surface）；`undefined` = 全部。 */
  readonly type: string | undefined;
  readonly sort?: ReturnType<typeof normalizePredictionSearchSort> | undefined;
  readonly status?: ReturnType<typeof normalizePredictionSearchStatus> | undefined;
}

/**
 * `/prediction/$category` —— 分类落地面（ticket 04；crypto = bespoke surface ticket 05）。
 *
 * ⚠️ **1 段动态路由的消歧**（ADR-B）：`$category` 与旧详情 `/prediction/<slug>` 共享 1 段命名空间。
 * 详情已迁静态段 `/prediction/markets/<slug>`（排位高于动态段，不撞）。本路由 `beforeLoad` 把
 * **非已知分类**的 1 段（= 旧详情深链 / 垃圾）302 到 `/prediction/markets/<slug>`——线上旧链接不 404。
 */
export const Route = createFileRoute("/$locale/prediction_/$category")({
  validateSearch: (search): PredictionCategorySearch => ({
    q: normalizeQuery(search["q"]),
    type: normalizePredictionType(search["type"]),
    sort: optionalPredictionSearchSort(normalizePredictionSearchSort(search["sort"])),
    status: optionalPredictionSearchStatus(normalizePredictionSearchStatus(search["status"])),
  }),
  beforeLoad: ({ params }) => {
    if (!isPredictionCategoryKey(params.category)) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
      throw redirect({
        to: "/$locale/prediction/markets/$eventSlug",
        params: { locale: params.locale, eventSlug: params.category },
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

/** 已知分类 key（beforeLoad 已保证 `$category` ∈ 此集合，component 可安全窄化）。 */
export type { PredictionCategoryKey };
