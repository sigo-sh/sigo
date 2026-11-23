import converter from "json-2-csv";
import fs from "fs";
const files = fs.readdirSync("./src/locales/");

const languages = {};

files.forEach((f) => {
  const message = JSON.parse(fs.readFileSync(`./src/locales/${f}`, "utf-8"));

  const lang = f.replace(".json", "");
  if (!languages[lang]) {
    languages[lang] = {};
  }
  Object.keys(message).forEach((k) => {
    languages[lang][k] = message[k];
  });
});
const csvData = Object.keys(languages["en-US"]).map((k) => {
  return {
    key: k,
    "en-US": languages["en-US"][k] || "",
    ...Object.fromEntries(files.filter((f) => f != "en-US.json").map((f) => [f.replace(".json", ""), languages[f.replace(".json", "")][k] || ""])),
  };
});
const csv = await converter.json2csv(csvData, {});

fs.writeFileSync(`./messages.csv`, csv);
