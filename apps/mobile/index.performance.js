// 独立测量入口；package.json 的 main 与 Release 构建均继续使用 index.js。
// eslint-disable-next-line import-x/no-relative-packages -- 独立诊断入口，不把 tooling 加入产品依赖。
import "../../tooling/mobile-performance/replayBootstrap";
import "./index";
