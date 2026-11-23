// 连接器标（设计系统「图标与标识」里服务商 logo 的同一条例外）：只作身份标识，认 connector 不认某一次连接。
// 标直接贴在行上，不垫底色。Notion 是单色标，跟前景色。自加 MCP 没有品牌，用线性插头。未知 id 用标题首个字素。
import { useId } from "react";
import { Text, View } from "react-native";
import Svg, { Circle, Defs, G, LinearGradient, Path, Stop } from "react-native-svg";

import { isCustomMcpConnectorId } from "@sigla/connectors/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { fixedColors } from "../../../ui";

const brand = fixedColors.connectorBrand;

/** 官方连接器标的结构：可选字段只在有该形态的标上出现（frame 定宽高、circle 渐变底、transform 位移）。 */
interface ConnectorMarkPath {
  readonly d: string;
  readonly fill?: string;
  readonly opacity?: number;
  readonly evenodd?: boolean;
}

interface ConnectorMark {
  readonly viewBox: string;
  readonly frame?: { readonly width: number; readonly height: number };
  readonly transform?: string;
  readonly circle?: {
    readonly cx: number;
    readonly cy: number;
    readonly r: number;
    readonly from: string;
    readonly to: string;
  };
  readonly paths: readonly ConnectorMarkPath[];
}

type CatalogId = "gmail" | "google_calendar" | "google_drive" | "notion" | "telegram" | "hl";

/** 官方连接器标。Notion 不带 fill，渲染时跟前景色。 */
const connectorMarks: Record<CatalogId, ConnectorMark> = {
  gmail: {
    viewBox: "52 42 88 66",
    paths: [
      { d: "M58 108h14V74L52 59v43c0 3.32 2.69 6 6 6", fill: brand.gmailBlue },
      { d: "M120 108h14c3.32 0 6-2.69 6-6V59l-20 15", fill: brand.gmailGreen },
      { d: "M120 48v26l20-15v-8c0-7.42-8.47-11.65-14.4-7.2", fill: brand.gmailYellow },
      { d: "M72 74V48l24 18 24-18v26L96 92", fill: brand.gmailRed },
      { d: "M52 51v8l20 15V48l-5.6-4.2c-5.94-4.45-14.4-.22-14.4 7.2", fill: brand.gmailDarkRed },
    ],
  },
  google_calendar: {
    viewBox: "0 0 200 200",
    transform: "translate(3.75 3.75)",
    paths: [
      {
        d: "M148.882,43.618l-47.368-5.263l-57.895,5.263L38.355,96.25l5.263,52.632l52.632,6.579l52.632-6.579 l5.263-53.947L148.882,43.618z",
        fill: brand.calendarPaper,
      },
      {
        d: "M65.211,125.276c-3.934-2.658-6.658-6.539-8.145-11.671l9.132-3.763c0.829,3.158,2.276,5.605,4.342,7.342 c2.053,1.737,4.553,2.592,7.474,2.592c2.987,0,5.553-0.908,7.697-2.724s3.224-4.132,3.224-6.934c0-2.868-1.132-5.211-3.395-7.026 s-5.105-2.724-8.5-2.724h-5.276v-9.039H76.5c2.921,0,5.382-0.789,7.382-2.368c2-1.579,3-3.737,3-6.487 c0-2.447-0.895-4.395-2.684-5.855s-4.053-2.197-6.803-2.197c-2.684,0-4.816,0.711-6.395,2.145s-2.724,3.197-3.447,5.276 l-9.039-3.763c1.197-3.395,3.395-6.395,6.618-8.987c3.224-2.592,7.342-3.895,12.342-3.895c3.697,0,7.026,0.711,9.974,2.145 c2.947,1.434,5.263,3.421,6.934,5.947c1.671,2.539,2.5,5.382,2.5,8.539c0,3.224-0.776,5.947-2.329,8.184 c-1.553,2.237-3.461,3.947-5.724,5.145v0.539c2.987,1.25,5.421,3.158,7.342,5.724c1.908,2.566,2.868,5.632,2.868,9.211 s-0.908,6.776-2.724,9.579c-1.816,2.803-4.329,5.013-7.513,6.618c-3.197,1.605-6.789,2.421-10.776,2.421 C73.408,129.263,69.145,127.934,65.211,125.276z",
        fill: brand.calendarBlue,
      },
      {
        d: "M121.25,79.961l-9.974,7.25l-5.013-7.605l17.987-12.974h6.895v61.197h-9.895L121.25,79.961z",
        fill: brand.calendarBlue,
      },
      {
        d: "M148.882,196.25l47.368-47.368l-23.684-10.526l-23.684,10.526l-10.526,23.684L148.882,196.25z",
        fill: brand.calendarRed,
      },
      {
        d: "M33.092,172.566l10.526,23.684h105.263v-47.368H43.618L33.092,172.566z",
        fill: brand.calendarGreen,
      },
      {
        d: "M12.039-3.75C3.316-3.75-3.75,3.316-3.75,12.039v136.842l23.684,10.526l23.684-10.526V43.618h105.263 l10.526-23.684L148.882-3.75H12.039z",
        fill: brand.calendarLightBlue,
      },
      {
        d: "M-3.75,148.882v31.579c0,8.724,7.066,15.789,15.789,15.789h31.579v-47.368H-3.75z",
        fill: brand.calendarDarkGreen,
      },
      {
        d: "M148.882,43.618v105.263h47.368V43.618l-23.684-10.526L148.882,43.618z",
        fill: brand.calendarYellow,
      },
      {
        d: "M196.25,43.618V12.039c0-8.724-7.066-15.789-15.789-15.789h-31.579v47.368H196.25z",
        fill: brand.calendarNavy,
      },
    ],
  },
  google_drive: {
    viewBox: "0 0 87.3 78",
    paths: [
      {
        d: "m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z",
        fill: brand.driveBlue,
      },
      {
        d: "m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z",
        fill: brand.driveGreen,
      },
      {
        d: "m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z",
        fill: brand.driveRed,
      },
      {
        d: "m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z",
        fill: brand.driveDarkGreen,
      },
      {
        d: "m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z",
        fill: brand.driveLightBlue,
      },
      {
        d: "m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z",
        fill: brand.driveYellow,
      },
    ],
  },
  notion: {
    viewBox: "0 0 100 100",
    paths: [
      {
        d: "M61.35 0.227l-55.333 4.087C1.553 4.7 0 7.617 0 11.113v60.66c0 2.723 0.967 5.053 3.3 8.167l13.007 16.913c2.137 2.723 4.08 3.307 8.16 3.113l64.257 -3.89c5.433 -0.387 6.99 -2.917 6.99 -7.193V20.64c0 -2.21 -0.873 -2.847 -3.443 -4.733L74.167 3.143c-4.273 -3.107 -6.02 -3.5 -12.817 -2.917zM25.92 19.523c-5.247 0.353 -6.437 0.433 -9.417 -1.99L8.927 11.507c-0.77 -0.78 -0.383 -1.753 1.557 -1.947l53.193 -3.887c4.467 -0.39 6.793 1.167 8.54 2.527l9.123 6.61c0.39 0.197 1.36 1.36 0.193 1.36l-54.933 3.307 -0.68 0.047zM19.803 88.3V30.367c0 -2.53 0.777 -3.697 3.103 -3.893L86 22.78c2.14 -0.193 3.107 1.167 3.107 3.693v57.547c0 2.53 -0.39 4.67 -3.883 4.863l-60.377 3.5c-3.493 0.193 -5.043 -0.97 -5.043 -4.083zm59.6 -54.827c0.387 1.75 0 3.5 -1.75 3.7l-2.91 0.577v42.773c-2.527 1.36 -4.853 2.137 -6.797 2.137 -3.107 0 -3.883 -0.973 -6.21 -3.887l-19.03 -29.94v28.967l6.02 1.363s0 3.5 -4.857 3.5l-13.39 0.777c-0.39 -0.78 0 -2.723 1.357 -3.11l3.497 -0.97v-38.3L30.48 40.667c-0.39 -1.75 0.58 -4.277 3.3 -4.473l14.367 -0.967 19.8 30.327v-26.83l-5.047 -0.58c-0.39 -2.143 1.163 -3.7 3.103 -3.89l13.4 -0.78z",
        evenodd: true,
      },
    ],
  },
  telegram: {
    viewBox: "0 0 240 240",
    circle: { cx: 120, cy: 120, r: 120, from: brand.telegramStart, to: brand.telegramEnd },
    paths: [
      {
        d: "M81.229,128.772l14.237,39.406s1.78,3.687,3.686,3.687,30.255-29.492,30.255-29.492l31.525-60.89L81.737,118.6Z",
        fill: brand.telegramShadow,
      },
      {
        d: "M100.106,138.878l-2.733,29.046s-1.144,8.9,7.754,0,17.415-15.763,17.415-15.763",
        fill: brand.telegramShade,
      },
      {
        d: "M81.486,130.178,52.2,120.636s-3.5-1.42-2.373-4.64c.232-.664.7-1.229,2.1-2.2,6.489-4.523,120.106-45.36,120.106-45.36s3.208-1.081,5.1-.362a2.766,2.766,0,0,1,1.885,2.055,9.357,9.357,0,0,1,.254,2.585c-.009.752-.1,1.449-.169,2.542-.692,11.165-21.4,94.493-21.4,94.493s-1.239,4.876-5.678,5.043A8.13,8.13,0,0,1,146.1,172.5c-8.711-7.493-38.819-27.727-45.472-32.177a1.27,1.27,0,0,1-.546-.9c-.093-.469.417-1.05.417-1.05s52.426-46.6,53.821-51.492c.108-.379-.3-.566-.848-.4-3.482,1.281-63.844,39.4-70.506,43.607A3.21,3.21,0,0,1,81.486,130.178Z",
        fill: brand.telegramPaper,
      },
    ],
  },
  // app.hyperliquid.xyz 顶栏 `/images/blob.svg`。原色是暗底上的近白，这里跟前景色。
  hl: {
    viewBox: "0 0 36 26",
    frame: { width: 26, height: 19 },
    paths: [
      {
        d: "M35.9988 12.8748C36.0316 15.7413 35.4131 18.4805 34.1981 21.0976C32.4631 24.8241 28.3036 27.8712 24.5052 24.6277C21.4074 21.9841 20.8328 16.6172 16.1916 15.8316C10.0507 15.1096 9.90294 22.0159 5.89115 22.7963C1.41961 23.6775 -0.0636022 16.3837 0.00207516 13.0712C0.0677525 9.75868 0.97629 5.10315 4.8622 5.10315C9.33374 5.10315 9.63476 11.6697 15.3104 11.3141C20.9313 10.9425 21.0298 4.11047 24.7022 1.1855C27.8712 -1.34134 31.5984 0.511321 33.4647 3.55308C35.1942 6.36657 35.955 9.66844 35.9933 12.8748H35.9988Z",
      },
    ],
  },
};

const PLUG_PATHS = [
  "M12 22v-5",
  "M9 8V2",
  "M15 8V2",
  "M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z",
] as const;

function isCatalogId(connectorId: string): connectorId is CatalogId {
  return Object.hasOwn(connectorMarks, connectorId);
}

function initialOf(title: string): string {
  return Array.from(title.trim())[0] ?? "";
}

type ConnectorLogoProps = {
  /** 不传 = 装饰：相邻文字已经写出名字，子节点也不进读屏。 */
  readonly accessibilityLabel?: string;
} & (
  | { readonly kind: "custom-mcp" }
  | { readonly kind?: undefined; readonly connectorId: string; readonly title: string }
);

function CatalogMark({
  id,
  size,
  foreground,
}: {
  id: CatalogId;
  size: number;
  foreground: string;
}) {
  const mark = connectorMarks[id];
  const frame = mark.frame ?? { width: size, height: size };
  const gradientId = useId().replaceAll(":", "");
  return (
    <Svg
      viewBox={mark.viewBox}
      width={frame.width}
      height={frame.height}
      preserveAspectRatio="xMidYMid meet"
    >
      {mark.circle !== undefined && (
        <>
          <Defs>
            <LinearGradient id={gradientId} x1="120" y1="240" x2="120" y2="0">
              <Stop offset="0" stopColor={mark.circle.from} />
              <Stop offset="1" stopColor={mark.circle.to} />
            </LinearGradient>
          </Defs>
          <Circle
            cx={mark.circle.cx}
            cy={mark.circle.cy}
            r={mark.circle.r}
            fill={`url(#${gradientId})`}
          />
        </>
      )}
      <G transform={mark.transform}>
        {mark.paths.map((path) => (
          <Path
            key={path.d}
            d={path.d}
            fill={path.fill ?? foreground}
            opacity={path.opacity}
            fillRule={path.evenodd === true ? "evenodd" : undefined}
            clipRule={path.evenodd === true ? "evenodd" : undefined}
          />
        ))}
      </G>
    </Svg>
  );
}

const ROW_MARK = 24;

export function ConnectorLogo(props: ConnectorLogoProps) {
  const size = ROW_MARK;
  const colors = useThemeColors();
  const named = props.accessibilityLabel !== undefined;
  const connectorId = props.kind === "custom-mcp" ? undefined : props.connectorId;
  const plug =
    props.kind === "custom-mcp" ||
    (connectorId !== undefined && isCustomMcpConnectorId(connectorId));
  const catalogId = connectorId !== undefined && isCatalogId(connectorId) ? connectorId : undefined;
  const frame =
    catalogId === undefined
      ? { width: size, height: size }
      : (connectorMarks[catalogId].frame ?? { width: size, height: size });
  const letter =
    plug || catalogId !== undefined
      ? ""
      : initialOf(props.kind === "custom-mcp" ? "" : props.title);
  return (
    <View
      accessible={named}
      accessibilityElementsHidden={!named}
      importantForAccessibility={named ? "auto" : "no-hide-descendants"}
      {...(named
        ? { accessibilityLabel: props.accessibilityLabel, accessibilityRole: "image" as const }
        : {})}
      className="items-center justify-center"
      style={{ width: frame.width, height: frame.height }}
    >
      {plug ? (
        <Svg
          viewBox="0 0 24 24"
          width={size}
          height={size}
          fill="none"
          stroke={colors.foreground}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {PLUG_PATHS.map((d) => (
            <Path key={d} d={d} />
          ))}
        </Svg>
      ) : catalogId !== undefined ? (
        <CatalogMark id={catalogId} size={size} foreground={colors.foreground} />
      ) : (
        letter !== "" && (
          <Text
            accessible={false}
            className="text-label font-semibold"
            style={{ color: colors.foreground }}
          >
            {letter}
          </Text>
        )
      )}
    </View>
  );
}
