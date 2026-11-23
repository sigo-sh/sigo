import { createFileRoute } from "@tanstack/react-router";

const SEO_STRINGS = {
  "en-US": {
    title: "Vault Details | Sigla",
    desc: "Review Hyperliquid vault performance, leader details, and depositor metrics on Sigla.",
  },
  "zh-CN": {
    title: "Vault Details | Sigla",
    desc: "在 Sigla 查看 Hyperliquid 金库表现、leader 信息和存款人指标。",
  },
  "zh-TW": {
    title: "金庫詳情 | Sigla",
    desc: "在 Sigla 檢視 Hyperliquid 金庫績效、管理人資訊與入金者指標。",
  },
  "ja-JP": {
    title: "Vaultの詳細 | Sigla",
    desc: "SiglaでHyperliquid Vaultの運用実績、リーダー情報、入金者指標を確認できます。",
  },
  "ko-KR": {
    title: "Vault 상세 | Sigla",
    desc: "Sigla에서 Hyperliquid Vault 성과, 리더 정보 및 예치자 지표를 확인하세요.",
  },
  "es-LA": {
    title: "Detalles de la bóveda | Sigla",
    desc: "Consulta en Sigla el rendimiento, los datos del líder y las métricas de depositantes de una bóveda de Hyperliquid.",
  },
  "de-DE": {
    title: "Vault-Details | Sigla",
    desc: "Prüfe auf Sigla Performance, Leader-Daten und Einzahlerkennzahlen eines Hyperliquid Vaults.",
  },
  "fr-FR": {
    title: "Détails du vault | Sigla",
    desc: "Consultez sur Sigla les performances, les informations du leader et les indicateurs des déposants d’un vault Hyperliquid.",
  },
  "it-IT": {
    title: "Dettagli del vault | Sigla",
    desc: "Consulta su Sigla le prestazioni, le informazioni sul gestore e le metriche dei depositanti di un vault Hyperliquid.",
  },
  "pt-PT": {
    title: "Detalhes do vault | Sigla",
    desc: "Consulte na Sigla o desempenho, os dados do gestor e as métricas dos depositantes de um vault da Hyperliquid.",
  },
  "tr-TR": {
    title: "Vault ayrıntıları | Sigla",
    desc: "Sigla'te bir Hyperliquid vault'unun performansını, lider bilgilerini ve yatırımcı ölçümlerini inceleyin.",
  },
  "ru-RU": {
    title: "Сведения о Vault | Sigla",
    desc: "Просматривайте на Sigla доходность Vault Hyperliquid, сведения о лидере и показатели вкладчиков.",
  },
  "fil-PH": {
    title: "Mga detalye ng Vault | Sigla",
    desc: "Suriin sa Sigla ang performance ng Hyperliquid Vault, detalye ng leader, at depositor metrics.",
  },
  "th-TH": {
    title: "รายละเอียด Vault | Sigla",
    desc: "ตรวจสอบประสิทธิภาพ Vault ของ Hyperliquid รายละเอียด Leader และข้อมูลผู้ฝากบน Sigla",
  },
  "vi-VN": {
    title: "Chi tiết Vault | Sigla",
    desc: "Xem hiệu suất Vault Hyperliquid, thông tin Leader và số liệu người nạp trên Sigla.",
  },
  "id-ID": {
    title: "Detail Vault | Sigla",
    desc: "Tinjau performa Vault Hyperliquid, detail Leader, dan metrik deposan di Sigla.",
  },
  "ms-MY": {
    title: "Butiran Vault | Sigla",
    desc: "Semak prestasi Vault Hyperliquid, butiran Leader dan metrik pendeposit di Sigla.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

export const Route = createFileRoute("/$locale/vaults_/$vaultAddress")({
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
