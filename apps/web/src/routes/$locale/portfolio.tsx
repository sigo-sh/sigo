import { createFileRoute } from "@tanstack/react-router";

import { PORTFOLIO_ACTIVITY_TABS, type PortfolioActivityTab } from "@/pages/portfolio/types";

const SEO_STRINGS = {
  "en-US": {
    title: "Portfolio | Sigla",
    desc: "Review Hyperliquid account value, balances, positions, activity, and fees on Sigla.",
  },
  "zh-CN": {
    title: "Portfolio | Sigla",
    desc: "在 Sigla 查看 Hyperliquid 账户权益、余额、持仓、活动和费率。",
  },
  "zh-TW": {
    title: "投資組合 | Sigla",
    desc: "在 Sigla 檢視 Hyperliquid 帳戶權益、餘額、倉位、活動與費率。",
  },
  "ja-JP": {
    title: "ポートフォリオ | Sigla",
    desc: "SiglaでHyperliquidアカウントの資産価値、残高、ポジション、取引履歴、手数料を確認できます。",
  },
  "ko-KR": {
    title: "포트폴리오 | Sigla",
    desc: "Sigla에서 Hyperliquid 계정 가치, 잔액, 포지션, 활동 및 수수료를 확인하세요.",
  },
  "es-LA": {
    title: "Portafolio | Sigla",
    desc: "Consulta en Sigla el valor, los saldos, las posiciones, la actividad y las comisiones de tu cuenta de Hyperliquid.",
  },
  "de-DE": {
    title: "Portfolio | Sigla",
    desc: "Prüfe auf Sigla Kontowert, Guthaben, Positionen, Aktivitäten und Gebühren deines Hyperliquid-Kontos.",
  },
  "fr-FR": {
    title: "Portefeuille | Sigla",
    desc: "Consultez sur Sigla la valeur, les soldes, les positions, l’activité et les frais de votre compte Hyperliquid.",
  },
  "it-IT": {
    title: "Portafoglio | Sigla",
    desc: "Consulta su Sigla il valore, i saldi, le posizioni, l’attività e le commissioni del tuo account Hyperliquid.",
  },
  "pt-PT": {
    title: "Portefólio | Sigla",
    desc: "Consulte na Sigla o valor, os saldos, as posições, a atividade e as comissões da sua conta Hyperliquid.",
  },
  "tr-TR": {
    title: "Portföy | Sigla",
    desc: "Sigla'te Hyperliquid hesabınızın değerini, bakiyelerini, pozisyonlarını, etkinliğini ve ücretlerini görüntüleyin.",
  },
  "ru-RU": {
    title: "Портфель | Sigla",
    desc: "Просматривайте стоимость аккаунта Hyperliquid, балансы, позиции, операции и комиссии на Sigla.",
  },
  "fil-PH": {
    title: "Portfolio | Sigla",
    desc: "Suriin sa Sigla ang account value, mga balance, position, activity, at fee ng iyong Hyperliquid account.",
  },
  "th-TH": {
    title: "พอร์ตโฟลิโอ | Sigla",
    desc: "ตรวจสอบมูลค่าบัญชี ยอดคงเหลือ สถานะ กิจกรรม และค่าธรรมเนียมของบัญชี Hyperliquid บน Sigla",
  },
  "vi-VN": {
    title: "Danh mục đầu tư | Sigla",
    desc: "Theo dõi giá trị tài khoản, số dư, vị thế, hoạt động và phí của tài khoản Hyperliquid trên Sigla.",
  },
  "id-ID": {
    title: "Portofolio | Sigla",
    desc: "Pantau nilai akun, saldo, posisi, aktivitas, dan biaya akun Hyperliquid di Sigla.",
  },
  "ms-MY": {
    title: "Portfolio | Sigla",
    desc: "Pantau nilai akaun, baki, kedudukan, aktiviti dan yuran akaun Hyperliquid di Sigla.",
  },
} as const;

const seoFor = (locale: string) =>
  SEO_STRINGS[locale as keyof typeof SEO_STRINGS] ?? SEO_STRINGS["en-US"];

interface PortfolioSearch {
  readonly tab?: PortfolioActivityTab;
}

export const Route = createFileRoute("/$locale/portfolio")({
  validateSearch: (search): PortfolioSearch => {
    const tab = search["tab"];
    if (typeof tab === "string" && PORTFOLIO_ACTIVITY_TABS.includes(tab as PortfolioActivityTab)) {
      return { tab: tab as PortfolioActivityTab };
    }
    return {};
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
