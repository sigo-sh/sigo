/**
 * `/{locale}/prediction/mine` — My Predictions（Polymarket 只读账户面，ADR-0065 Addendum 6）。
 *
 * ⚠️ **已知且已接受的遮蔽风险**（写在这里是为了让将来撞上的人一眼见根因，别把它当诡异 bug）：
 * 本路由与 `prediction_.$eventSlug.tsx` **同层竞争**，TanStack 静态段优先于动态段 ⇒
 * **Gamma 若出一个 slug = `mine` 的事件，它的详情页会被本路由永久遮蔽，且无法探测**
 * （我们不会收到任何冲突信号，那个事件就是打不开）。
 * 换任何静态段（`portfolio` / `me` / …）同理——这是「静态段 + 同层动态段」的结构代价，非本名之过。
 */
import { createFileRoute } from "@tanstack/react-router";

const SEO_STRINGS = {
  "en-US": {
    title: "My Predictions | Sigla",
    desc: "View your Polymarket prediction positions, orders, and activity on Sigla.",
  },
  "zh-CN": {
    title: "My Predictions | Sigla",
    desc: "在 Sigla 查看你的 Polymarket 预测持仓、订单与活动记录。",
  },
  "zh-TW": {
    title: "我的預測 | Sigla",
    desc: "在 Sigla 檢視你的 Polymarket 預測倉位、訂單與活動紀錄。",
  },
  "ja-JP": {
    title: "マイ予測 | Sigla",
    desc: "SiglaでPolymarketのポジション、注文、取引履歴を確認できます。",
  },
  "ko-KR": {
    title: "내 예측 | Sigla",
    desc: "Sigla에서 Polymarket 예측 포지션, 주문 및 활동을 확인하세요.",
  },
  "es-LA": {
    title: "Mis predicciones | Sigla",
    desc: "Consulta en Sigla tus posiciones, órdenes y actividad de predicción de Polymarket.",
  },
  "de-DE": {
    title: "Meine Prognosen | Sigla",
    desc: "Prüfe auf Sigla deine Polymarket Prognosepositionen, Orders und Aktivitäten.",
  },
  "fr-FR": {
    title: "Mes prédictions | Sigla",
    desc: "Consultez sur Sigla vos positions, vos ordres et votre activité sur les marchés prédictifs Polymarket.",
  },
  "it-IT": {
    title: "Le mie previsioni | Sigla",
    desc: "Consulta su Sigla le tue posizioni, i tuoi ordini e la tua attività nei mercati di previsione Polymarket.",
  },
  "pt-PT": {
    title: "As minhas previsões | Sigla",
    desc: "Consulte na Sigla as suas posições, ordens e atividade nos mercados de previsão da Polymarket.",
  },
  "tr-TR": {
    title: "Tahminlerim | Sigla",
    desc: "Sigla'te Polymarket tahmin pozisyonlarınızı, emirlerinizi ve etkinliğinizi görüntüleyin.",
  },
  "ru-RU": {
    title: "Мои прогнозы | Sigla",
    desc: "Просматривайте свои позиции, ордера и операции на рынках прогнозов Polymarket в Sigla.",
  },
  "fil-PH": {
    title: "Aking mga prediction | Sigla",
    desc: "Tingnan sa Sigla ang iyong mga prediction position, order, at activity sa Polymarket.",
  },
  "th-TH": {
    title: "การคาดการณ์ของฉัน | Sigla",
    desc: "ดูสถานะ คำสั่ง และกิจกรรมในตลาดคาดการณ์ Polymarket ของคุณบน Sigla",
  },
  "vi-VN": {
    title: "Dự đoán của tôi | Sigla",
    desc: "Xem các vị thế, lệnh và hoạt động dự đoán Polymarket của bạn trên Sigla.",
  },
  "id-ID": {
    title: "Prediksi saya | Sigla",
    desc: "Lihat posisi, order, dan aktivitas pasar prediksi Polymarket Anda di Sigla.",
  },
  "ms-MY": {
    title: "Ramalan saya | Sigla",
    desc: "Lihat kedudukan, pesanan dan aktiviti pasaran ramalan Polymarket anda di Sigla.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

export const Route = createFileRoute("/$locale/prediction_/mine")({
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
