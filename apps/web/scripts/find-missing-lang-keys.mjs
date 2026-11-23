/**
 * 寻找zh-CN.json中存在，而其他语言文件中不存在的key
 * 在根目录使用 `node ./scripts/find-missing-lang-keys.mjs [target-lang]` 运行
 * 例如: node ./scripts/find-missing-lang-keys.mjs ru-RU
 */
import fs from "fs";

const findMissingKeys = (baseLang = "zh-CN", targetLang = "ru-RU") => {
  const baseLangFile = `./src/locales/${baseLang}.json`;
  const targetLangFile = `./src/locales/${targetLang}.json`;

  // 检查文件是否存在
  if (!fs.existsSync(baseLangFile)) {
    console.error(`${baseLang}.json文件不存在:`, baseLangFile);
    process.exit(1);
  }

  if (!fs.existsSync(targetLangFile)) {
    console.error(`${targetLang}.json文件不存在:`, targetLangFile);
    process.exit(1);
  }

  const baseLangKeys = JSON.parse(fs.readFileSync(baseLangFile, "utf-8"));
  const targetLangKeys = JSON.parse(fs.readFileSync(targetLangFile, "utf-8"));

  // 找出基础语言中存在但目标语言中不存在的key
  const missingKeys = Object.keys(baseLangKeys).filter(key => !targetLangKeys.hasOwnProperty(key));

  console.log(`${baseLang}.json 中有 ${Object.keys(baseLangKeys).length} 个key`);
  console.log(`${targetLang}.json 中有 ${Object.keys(targetLangKeys).length} 个key`);
  console.log(`${targetLang}.json 中缺失 ${missingKeys.length} 个key:\n`);

  // 输出缺失的key和对应的值
  const missingKeysWithValues = {};
  missingKeys.forEach(key => {
    missingKeysWithValues[key] = baseLangKeys[key];
  });

  console.log(JSON.stringify(missingKeysWithValues, null, 2));
};

// 从命令行参数获取目标语言，默认为ru-RU
const targetLang = process.argv[2] || "ru-RU";
findMissingKeys("zh-CN", targetLang);
