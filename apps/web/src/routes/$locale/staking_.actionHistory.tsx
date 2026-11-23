import { createFileRoute } from "@tanstack/react-router";

const SEO_STRINGS = {
  "en-US": {
    title: "Staking Action History | Sigla",
    desc: "Review Hyperliquid staking action history on Sigla.",
  },
  "zh-CN": {
    title: "质押操作历史 | Sigla",
    desc: "在 Sigla 查看 Hyperliquid 质押操作历史。",
  },
  "zh-TW": {
    title: "質押操作歷史 | Sigla",
    desc: "在 Sigla 檢視 Hyperliquid 質押操作歷史。",
  },
  "ja-JP": {
    title: "ステーキング操作履歴 | Sigla",
    desc: "SiglaでHyperliquidのステーキング操作履歴を確認できます。",
  },
  "ko-KR": {
    title: "스테이킹 활동 내역 | Sigla",
    desc: "Sigla에서 Hyperliquid 스테이킹 활동 내역을 확인하세요.",
  },
  "es-LA": {
    title: "Historial de acciones de staking | Sigla",
    desc: "Consulta el historial de acciones de staking de Hyperliquid en Sigla.",
  },
  "de-DE": {
    title: "Staking-Aktionshistorie | Sigla",
    desc: "Prüfe die Staking-Aktionshistorie von Hyperliquid auf Sigla.",
  },
  "fr-FR": {
    title: "Historique des actions de staking | Sigla",
    desc: "Consultez l’historique des actions de staking Hyperliquid sur Sigla.",
  },
  "it-IT": {
    title: "Storico delle operazioni di staking | Sigla",
    desc: "Consulta lo storico delle operazioni di staking Hyperliquid su Sigla.",
  },
  "pt-PT": {
    title: "Histórico de ações de staking | Sigla",
    desc: "Consulte o histórico de ações de staking da Hyperliquid na Sigla.",
  },
  "tr-TR": {
    title: "Staking İşlem Geçmişi | Sigla",
    desc: "Sigla’te Hyperliquid staking işlem geçmişini inceleyin.",
  },
  "ru-RU": {
    title: "История действий по стейкингу | Sigla",
    desc: "Просматривайте историю действий по стейкингу Hyperliquid на Sigla.",
  },
  "fil-PH": {
    title: "History ng Staking Action | Sigla",
    desc: "Tingnan ang history ng Hyperliquid staking action sa Sigla.",
  },
  "th-TH": {
    title: "ประวัติรายการ Staking | Sigla",
    desc: "ดูประวัติรายการ Staking ของ Hyperliquid บน Sigla",
  },
  "vi-VN": {
    title: "Lịch sử hoạt động staking | Sigla",
    desc: "Xem lịch sử hoạt động staking Hyperliquid trên Sigla.",
  },
  "id-ID": {
    title: "Riwayat Aktivitas Staking | Sigla",
    desc: "Tinjau riwayat aktivitas staking Hyperliquid di Sigla.",
  },
  "ms-MY": {
    title: "Sejarah Aktiviti Staking | Sigla",
    desc: "Semak sejarah aktiviti staking Hyperliquid di Sigla.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

export const Route = createFileRoute("/$locale/staking_/actionHistory")({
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
