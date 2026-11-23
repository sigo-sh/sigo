import { useEffect } from "react";
import { useParams } from "@tanstack/react-router";

import { useLocaleLang, useSetLang } from "@/platform/i18n/localeStore";

import { Layout } from "./layout";

export function LocaleRoutePage(): React.ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const lang = useLocaleLang();
  const setLang = useSetLang();

  useEffect(() => {
    if (locale !== lang) setLang(locale);
  }, [locale, lang, setLang]);

  return <Layout />;
}
