import { createFileRoute } from "@tanstack/react-router";

import {
  upDownMarketSearch,
  type UpDownMarketSearch,
} from "@/pages/prediction/detail/updownChartView";

const SEO_STRINGS = {
  "en-US": {
    title: "Prediction Market | Sigla",
    desc: "View a Polymarket prediction market on Sigla, including probability history and pUSD settlement.",
  },
  "zh-CN": {
    title: "Prediction Market | Sigla",
    desc: "在 Sigla 查看 Polymarket 预测市场、概率历史与 pUSD 结算信息。",
  },
  "zh-TW": {
    title: "預測市場 | Sigla",
    desc: "在 Sigla 檢視 Polymarket 預測市場、機率紀錄與 pUSD 結算資訊。",
  },
  "ja-JP": {
    title: "予測市場 | Sigla",
    desc: "SiglaでPolymarket予測市場の確率推移とpUSD決済情報を確認できます。",
  },
  "ko-KR": {
    title: "예측 시장 | Sigla",
    desc: "Sigla에서 Polymarket 예측 시장의 확률 내역과 pUSD 결제 정보를 확인하세요.",
  },
  "es-LA": {
    title: "Mercado de predicción | Sigla",
    desc: "Consulta en Sigla un mercado de predicción de Polymarket, su historial de probabilidades y la liquidación en pUSD.",
  },
  "de-DE": {
    title: "Prognosemarkt | Sigla",
    desc: "Prüfe auf Sigla einen Polymarket Prognosemarkt, seinen Wahrscheinlichkeitsverlauf und die Abrechnung in pUSD.",
  },
  "fr-FR": {
    title: "Marché prédictif | Sigla",
    desc: "Consultez sur Sigla un marché prédictif Polymarket, l’historique de ses probabilités et son règlement en pUSD.",
  },
  "it-IT": {
    title: "Mercato di previsione | Sigla",
    desc: "Consulta su Sigla un mercato di previsione Polymarket, lo storico delle probabilità e il regolamento in pUSD.",
  },
  "pt-PT": {
    title: "Mercado de previsão | Sigla",
    desc: "Consulte na Sigla um mercado de previsão da Polymarket, o histórico de probabilidades e a liquidação em pUSD.",
  },
  "tr-TR": {
    title: "Tahmin piyasası | Sigla",
    desc: "Sigla'te bir Polymarket tahmin piyasasını, olasılık geçmişini ve pUSD cinsinden kapanışını inceleyin.",
  },
  "ru-RU": {
    title: "Рынок прогнозов | Sigla",
    desc: "Просматривайте на Sigla рынок прогнозов Polymarket, историю вероятности и расчёты в pUSD.",
  },
  "fil-PH": {
    title: "Prediction market | Sigla",
    desc: "Tingnan sa Sigla ang isang prediction market ng Polymarket, kasama ang probability history at settlement sa pUSD.",
  },
  "th-TH": {
    title: "ตลาดคาดการณ์ | Sigla",
    desc: "ดูตลาดคาดการณ์ของ Polymarket บน Sigla พร้อมประวัติความน่าจะเป็นและการชำระด้วย pUSD",
  },
  "vi-VN": {
    title: "Thị trường dự đoán | Sigla",
    desc: "Xem thị trường dự đoán Polymarket trên Sigla, gồm lịch sử xác suất và thanh toán bằng pUSD.",
  },
  "id-ID": {
    title: "Pasar prediksi | Sigla",
    desc: "Lihat pasar prediksi Polymarket di Sigla, lengkap dengan riwayat probabilitas dan penyelesaian dalam pUSD.",
  },
  "ms-MY": {
    title: "Pasaran ramalan | Sigla",
    desc: "Lihat pasaran ramalan Polymarket di Sigla, termasuk sejarah kebarangkalian dan penyelesaian dalam pUSD.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

export const Route = createFileRoute("/$locale/prediction_/markets/$eventSlug")({
  /**
   * `?view=price|prob` + `?side=up|down` —— updown 详情页那些**跟着用户走的视图态**
   * （票 07 / PRD D9c；选侧 = Addendum 12）。切窗时页内 state 会丢（跳远窗 / 刷新 / 分享），
   * 故这两档住 URL。非法值各自回落默认（= 不写那个参）。binary 详情页没有这两个开关，
   * 多带参无害。**归一化规则全在 `upDownMarketSearch` 那一处**，这里只接线。
   */
  validateSearch: (search): UpDownMarketSearch => upDownMarketSearch(search),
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
