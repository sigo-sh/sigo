/* eslint-disable no-console */
/**
 * 扫描代码中用到的多语言 key，检查是否在 ./src/locales/en-US.json 中。重复命名的key
 * 在根目录 使用 `node ./scripts/find-repeat-i18n-keys` 运行
 */
import fs from "fs";

const existingKeys = JSON.parse(fs.readFileSync("./src/locales/en-US.json", "utf-8"));
const findDuplicateKeys1 = (jsonObj) => {
  const keys = Object.keys(jsonObj);
  const duplicateKeys = [];
  for (const key in jsonObj) {
    if (keys[key]) {
      duplicateKeys.push(key);
    } else {
      keys[key] = true;
    }
  }
  return duplicateKeys;
};

// 使用函数
const duplicates = findDuplicateKeys1(existingKeys);
console.log(duplicates); // 输出重复的key
