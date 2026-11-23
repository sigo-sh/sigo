import { readFile, writeFile } from "node:fs/promises";

import { formatter } from "@lingui/format-po";
import OpenCC from "opencc-js";

// 只写源 catalog（ADR-0332）；两壳 .po 随后由 `pnpm i18n:split` 生成。
const catalogPairs = [
  [
    "packages/i18n-catalog/locales/zh-CN/messages.po",
    "packages/i18n-catalog/locales/zh-TW/messages.po",
  ],
];

const po = formatter();
const toTaiwanChinese = OpenCC.Converter({ from: "cn", to: "twp" });
const TAIWAN_TERMS = [
  ["暫不支持", "暫不支援"],
  ["不支持", "不支援"],
  ["賬戶", "帳戶"],
  ["行情數據", "行情資料"],
  ["數據", "資料"],
  ["通過", "透過"],
  ["斷開連接", "中斷連線"],
  ["未連接", "未連線"],
  ["已連接", "已連線"],
  ["連接", "連線"],
  ["充值", "入金"],
  ["提現", "提領"],
  ["滑點", "滑價"],
  ["轉賬", "轉帳"],
  ["入賬", "入帳"],
  ["到賬", "入帳"],
  ["撤單", "取消訂單"],
  ["持倉", "倉位"],
  ["移動端", "行動版"],
  ["登錄", "登入"],
  ["加載", "載入"],
  ["網絡", "網路"],
  ["聯系", "聯絡"],
  ["獲取", "取得"],
  ["彈窗", "對話框"],
  ["配置", "設定"],
  ["閾值", "門檻值"],
  ["單個", "單一"],
  ["agent wallet", "API 錢包"],
  ["agent 錢包", "API 錢包"],
  ["master wallet", "主錢包"],
  ["master 錢包", "主錢包"],
];

function sourceKey(id, entry) {
  return `${entry.context ?? ""}\u0000${entry.message ?? id}`;
}

function normalizeTaiwanTerms(message) {
  return TAIWAN_TERMS.reduce(
    (normalized, [mainlandTerm, taiwanTerm]) => normalized.replaceAll(mainlandTerm, taiwanTerm),
    toTaiwanChinese(message),
  );
}

for (const [sourcePath, targetPath] of catalogPairs) {
  const [sourceText, targetText] = await Promise.all([
    readFile(sourcePath, "utf8"),
    readFile(targetPath, "utf8"),
  ]);
  const [sourceCatalog, targetCatalog] = await Promise.all([
    po.parse(sourceText),
    po.parse(targetText),
  ]);

  const sourceTranslations = new Map(
    Object.entries(sourceCatalog)
      .filter(([, entry]) => !entry.obsolete && entry.translation.length > 0)
      .map(([id, entry]) => [sourceKey(id, entry), entry.translation]),
  );

  let filled = 0;
  let normalized = 0;
  for (const [id, entry] of Object.entries(targetCatalog)) {
    if (entry.obsolete) continue;
    if (entry.translation.length === 0) {
      const sourceTranslation = sourceTranslations.get(sourceKey(id, entry));
      if (sourceTranslation === undefined) continue;
      entry.translation = toTaiwanChinese(sourceTranslation);
      filled += 1;
    }

    const normalizedTranslation = normalizeTaiwanTerms(entry.translation);
    if (normalizedTranslation !== entry.translation) {
      entry.translation = normalizedTranslation;
      normalized += 1;
    }
  }

  if (filled > 0 || normalized > 0) {
    await writeFile(
      targetPath,
      po.serialize(targetCatalog, {
        existing: targetText,
        locale: "zh-TW",
        sourceLocale: "en-US",
      }),
    );
  }

  process.stdout.write(
    `Seeded ${filled} and normalized ${normalized} draft translations in ${targetPath}\n`,
  );
}
