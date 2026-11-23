// Prediction tab（底部导航第 3 格，SIGLA-544）—— 对照设计稿 screen-prediction.jsx / pred-list.jsx。
//
// 本屏是**编排器**：持有分类选中态 + 渲共享顶栏 chrome（标题 + 分类 rail），按分类委托给独立挂载的
// surface 组件。每个 surface 只在选中时挂载 → 只有它发自己那一发请求（切走即卸载）；这一点不是风格
// 偏好：`useSurfaceEvents` / `useCryptoSurfaceEvents` / `useWeatherSurface` **都没有 `enabled` 旋钮**，
// 无条件调用等于每次进面把十二个分类的请求一起打出去。
//
// 首版范围 = **列表 + 详情，全只读**（SIGLA-544 决策 1）：下单是签名活路径，须独立 testnet QA 才能
// 上生产（根 AGENTS.md「现状约束」）⇒ 稿里通向下单票据的 CTA 一律不渲成活按钮（见 PriceReadout）。
// 数据全部经 @sigla/prediction 的 `.` 门 headless + domain 投影（ADR-0049），壳侧零投影。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";

import {
  registrySurfaceKey,
  TRENDING_CATEGORY_KEY,
  type PredictionCategory,
} from "@sigla/prediction/shell";

import { useMobileLocaleStore } from "../../platform/i18n/localeStore";
import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { Header, Screen } from "../../ui";
import { CryptoSurface } from "./browse/CryptoSurface";
import { PredictionCategoryRail } from "./browse/PredictionCategoryRail";
import { RegistrySurface } from "./browse/RegistrySurface";
import { TrendingSurface } from "./browse/TrendingSurface";
import { WeatherSurface } from "./browse/WeatherSurface";

function CategorySurface({ category, locale }: { category: PredictionCategory; locale: string }) {
  if (category === TRENDING_CATEGORY_KEY) return <TrendingSurface locale={locale} />;
  if (category === "crypto") return <CryptoSurface locale={locale} />;
  if (category === "weather") return <WeatherSurface locale={locale} />;
  const surfaceKey = registrySurfaceKey(category);
  // registry 之外只剩上面三档（联合已穷尽）；真漏了一档时空面比崩页诚实。
  if (surfaceKey === null) return null;
  return <RegistrySurface surfaceKey={surfaceKey} locale={locale} />;
}

export function PredictionScreen() {
  // 边界包调用点、屏体零 hook（SIGLA-713 设备档实证发现的坑）：hook 抛出若发生在这一层，
  // `ScreenErrorBoundary` 的 JSX 描述符还没构造，逃出边界命中根边界，殃及其余常驻 tab。
  return (
    <ScreenErrorBoundary scope="prediction">
      <PredictionScreenBody />
    </ScreenErrorBoundary>
  );
}

function PredictionScreenBody() {
  const { t } = useLingui();
  const locale = useMobileLocaleStore((state) => state.locale);
  const [category, setCategory] = useState<PredictionCategory>(TRENDING_CATEGORY_KEY);

  return (
    <ScreenDemandBoundary>
      <Screen surface="plain">
        <Header
          title={t({ message: "Prediction", context: "bottom-navigation" })}
          border={false}
          sub={<PredictionCategoryRail active={category} onChange={setCategory} />}
        />
        {/* key = 分类 ⇒ 切分类整块重挂：surface 各自的 hook 随之订阅/退订，不会留着上一面的轮询。 */}
        <CategorySurface key={category} category={category} locale={locale} />
      </Screen>
    </ScreenDemandBoundary>
  );
}
