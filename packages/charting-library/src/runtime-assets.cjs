// CommonJS 桥接：apps/web/rsbuild.config.js 用 require() 加载本模块
// .ts 版本是给 TS 工程消费的；本文件给 Node CJS 工具（rsbuild config 是 CJS）用
const path = require("node:path");

const VENDOR_ROOT = path.resolve(__dirname, "../vendor");

const STATIC_COPY_PATTERNS = [
  {
    from: path.resolve(VENDOR_ROOT, "v27"),
    to: "chart_library",
    globOptions: {
      ignore: ["**/*.d.ts", "**/package.json", "**/datafeeds/**"],
    },
  },
];

module.exports = { STATIC_COPY_PATTERNS };
