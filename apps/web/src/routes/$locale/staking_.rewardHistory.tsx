import { createFileRoute } from "@tanstack/react-router";

const SEO_STRINGS = {
  "en-US": {
    title: "Staking Reward History | Sigla",
    desc: "Review Hyperliquid staking reward history on Sigla.",
  },
  "zh-CN": {
    title: "质押奖励历史 | Sigla",
    desc: "在 Sigla 查看 Hyperliquid 质押奖励历史。",
  },
  "zh-TW": {
    title: "質押獎勵歷史 | Sigla",
    desc: "在 Sigla 檢視 Hyperliquid 質押獎勵歷史。",
  },
  "ja-JP": {
    title: "ステーキング報酬履歴 | Sigla",
    desc: "SiglaでHyperliquidのステーキング報酬履歴を確認できます。",
  },
  "ko-KR": {
    title: "스테이킹 리워드 내역 | Sigla",
    desc: "Sigla에서 Hyperliquid 스테이킹 리워드 내역을 확인하세요.",
  },
  "es-LA": {
    title: "Historial de recompensas de staking | Sigla",
    desc: "Consulta el historial de recompensas de staking de Hyperliquid en Sigla.",
  },
  "de-DE": {
    title: "Staking-Reward-Historie | Sigla",
    desc: "Prüfe die Staking-Reward-Historie von Hyperliquid auf Sigla.",
  },
  "fr-FR": {
    title: "Historique des récompenses de staking | Sigla",
    desc: "Consultez l’historique des récompenses de staking Hyperliquid sur Sigla.",
  },
  "it-IT": {
    title: "Storico delle ricompense di staking | Sigla",
    desc: "Consulta lo storico delle ricompense di staking Hyperliquid su Sigla.",
  },
  "pt-PT": {
    title: "Histórico de recompensas de staking | Sigla",
    desc: "Consulte o histórico de recompensas de staking da Hyperliquid na Sigla.",
  },
  "tr-TR": {
    title: "Staking Ödül Geçmişi | Sigla",
    desc: "Sigla’te Hyperliquid staking ödül geçmişini inceleyin.",
  },
  "ru-RU": {
    title: "История наград за стейкинг | Sigla",
    desc: "Просматривайте историю наград за стейкинг Hyperliquid на Sigla.",
  },
  "fil-PH": {
    title: "History ng Staking Reward | Sigla",
    desc: "Tingnan ang history ng Hyperliquid staking reward sa Sigla.",
  },
  "th-TH": {
    title: "ประวัติรางวัลจาก Staking | Sigla",
    desc: "ดูประวัติรางวัลจาก Staking ของ Hyperliquid บน Sigla",
  },
  "vi-VN": {
    title: "Lịch sử phần thưởng staking | Sigla",
    desc: "Xem lịch sử phần thưởng staking Hyperliquid trên Sigla.",
  },
  "id-ID": {
    title: "Riwayat Imbalan Staking | Sigla",
    desc: "Tinjau riwayat imbalan staking Hyperliquid di Sigla.",
  },
  "ms-MY": {
    title: "Sejarah Ganjaran Staking | Sigla",
    desc: "Semak sejarah ganjaran staking Hyperliquid di Sigla.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

export const Route = createFileRoute("/$locale/staking_/rewardHistory")({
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
