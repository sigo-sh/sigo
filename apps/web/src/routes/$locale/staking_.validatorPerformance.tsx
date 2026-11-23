import { createFileRoute } from "@tanstack/react-router";

const SEO_STRINGS = {
  "en-US": {
    title: "Validator Performance | Sigla",
    desc: "Review Hyperliquid validator performance and staking statistics on Sigla.",
  },
  "zh-CN": {
    title: "验证者表现 | Sigla",
    desc: "在 Sigla 查看 Hyperliquid 验证人表现与质押统计。",
  },
  "zh-TW": {
    title: "驗證者表現 | Sigla",
    desc: "在 Sigla 檢視 Hyperliquid 驗證人表現與質押統計。",
  },
  "ja-JP": {
    title: "バリデータのパフォーマンス | Sigla",
    desc: "SiglaでHyperliquidバリデーターの実績とステーキング統計を確認できます。",
  },
  "ko-KR": {
    title: "검증인 성과 | Sigla",
    desc: "Sigla에서 Hyperliquid 검증자 성과와 스테이킹 통계를 확인하세요.",
  },
  "es-LA": {
    title: "Desempeño del validador | Sigla",
    desc: "Consulta el rendimiento de los validadores de Hyperliquid y las estadísticas de staking en Sigla.",
  },
  "de-DE": {
    title: "Validator-Performance | Sigla",
    desc: "Prüfe die Performance der Hyperliquid-Validatoren und Staking-Statistiken auf Sigla.",
  },
  "fr-FR": {
    title: "Performance du validateur | Sigla",
    desc: "Consultez les performances des validateurs Hyperliquid et les statistiques de staking sur Sigla.",
  },
  "it-IT": {
    title: "Performance del validatore | Sigla",
    desc: "Consulta le prestazioni dei validatori Hyperliquid e le statistiche di staking su Sigla.",
  },
  "pt-PT": {
    title: "Desempenho do validador | Sigla",
    desc: "Consulte o desempenho dos validadores Hyperliquid e as estatísticas de staking na Sigla.",
  },
  "tr-TR": {
    title: "Validatör Performansı | Sigla",
    desc: "Sigla’te Hyperliquid doğrulayıcı performansını ve staking istatistiklerini inceleyin.",
  },
  "ru-RU": {
    title: "Показатели валидатора | Sigla",
    desc: "Просматривайте производительность валидаторов Hyperliquid и статистику стейкинга на Sigla.",
  },
  "fil-PH": {
    title: "Performance ng Validator | Sigla",
    desc: "Suriin ang performance ng mga validator ng Hyperliquid at mga istatistika ng staking sa Sigla.",
  },
  "th-TH": {
    title: "ผลการดำเนินงานของ Validator | Sigla",
    desc: "ดูประสิทธิภาพผู้ตรวจสอบของ Hyperliquid และสถิติสเตกกิงบน Sigla",
  },
  "vi-VN": {
    title: "Hiệu suất validator | Sigla",
    desc: "Xem hiệu suất trình xác thực Hyperliquid và thống kê staking trên Sigla.",
  },
  "id-ID": {
    title: "Kinerja Validator | Sigla",
    desc: "Tinjau kinerja validator Hyperliquid dan statistik staking di Sigla.",
  },
  "ms-MY": {
    title: "Prestasi Validator | Sigla",
    desc: "Semak prestasi pengesah Hyperliquid dan statistik staking di Sigla.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

export const Route = createFileRoute("/$locale/staking_/validatorPerformance")({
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
