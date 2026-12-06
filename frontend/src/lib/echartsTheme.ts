import * as echarts from "echarts";

export type ColorHabit = "cn" | "intl";

/**
 * 莫兰迪大地色系资产分类主色（严禁高饱和霓虹色）
 */
export const MORANDI_PALETTE = [
  "#5B7A68", // 鼠尾草绿
  "#C27D60", // 陶土棕
  "#4A5D6E", // 深海岩灰
  "#D4B483", // 暖沙黄
  "#7D6E83", // 烟熏紫灰
  "#7C9082", // 橄榄灰绿
  "#9E8472", // 暖褐灰
  "#6B7D8C", // 雾霾蓝灰
] as const;

/**
 * 陶土砖红色阶（柔和 4 阶：浅底 -> 深主色）
 */
export const TERRACOTTA_RED_SCALE = ["#F9ECE8", "#EED3CA", "#D99B89", "#C26D5A"] as const;

/**
 * 鼠尾草绿色阶（柔和 4 阶：浅底 -> 深主色）
 */
export const SAGE_GREEN_SCALE = ["#ECF2EE", "#D3E1D8", "#8FA999", "#5B7A68"] as const;

export const EDITORIAL_TOKENS = {
  bgPaper: "#FBF9F5",
  bgCard: "#FFFFFF",
  bgSubtle: "#F5F2EB",
  borderWarm: "#E6E2D8",
  textPrimary: "#1C1917",
  textSecondary: "#78716C",
  textMuted: "#A8A29E",
  unmappedMuted: "#B8B0A4",
} as const;

export interface SemanticPalette {
  profit: string;
  profitSoft: string;
  profitScale: readonly [string, string, string, string];
  loss: string;
  lossSoft: string;
  lossScale: readonly [string, string, string, string];
}

/**
 * 根据市场涨跌色习惯返回语义色：
 * - cn（默认）：红涨绿跌（盈利=陶土砖红 #C26D5A，亏损=鼠尾草绿 #5B7A68）
 * - intl：绿涨红跌（盈利=鼠尾草绿 #5B7A68，亏损=陶土砖红 #C26D5A）
 */
export function getSemanticPalette(habit: ColorHabit = "cn"): SemanticPalette {
  if (habit === "intl") {
    return {
      profit: "#5B7A68",
      profitSoft: "#ECF2EE",
      profitScale: SAGE_GREEN_SCALE,
      loss: "#C26D5A",
      lossSoft: "#F9ECE8",
      lossScale: TERRACOTTA_RED_SCALE,
    };
  }
  return {
    profit: "#C26D5A",
    profitSoft: "#F9ECE8",
    profitScale: TERRACOTTA_RED_SCALE,
    loss: "#5B7A68",
    lossSoft: "#ECF2EE",
    lossScale: SAGE_GREEN_SCALE,
  };
}

/**
 * 根据收益率百分比（如 +4.2 或 -3.1）映射 4 阶柔和热力背景色
 */
export function getReturnStepColor(pct: number | null | undefined, habit: ColorHabit = "cn"): {
  bg: string;
  text: string;
} {
  if (pct === null || pct === undefined || Math.abs(pct) < 0.005) {
    return { bg: EDITORIAL_TOKENS.bgSubtle, text: EDITORIAL_TOKENS.textSecondary };
  }
  const sem = getSemanticPalette(habit);
  const scale = pct > 0 ? sem.profitScale : sem.lossScale;
  const abs = Math.abs(pct);
  let idx = 0;
  if (abs >= 8) idx = 3;
  else if (abs >= 4) idx = 2;
  else if (abs >= 1.5) idx = 1;
  else idx = 0;

  return {
    bg: scale[idx],
    text: idx >= 3 ? "#FFFFFF" : EDITORIAL_TOKENS.textPrimary,
  };
}

/**
 * 面积图统一纯色低透明度填充规范（严禁使用垂直线性渐变填充）
 */
export function flatAreaStyle(color: string, opacity = 0.12) {
  return {
    color,
    opacity,
  };
}

export const EDITORIAL_ECHARTS_THEME_NAME = "monarch-editorial";

let themeRegistered = false;

export function ensureEditorialThemeRegistered(): void {
  if (themeRegistered) return;
  echarts.registerTheme(EDITORIAL_ECHARTS_THEME_NAME, {
    color: [...MORANDI_PALETTE],
    backgroundColor: "transparent",
    textStyle: {
      fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
      color: EDITORIAL_TOKENS.textPrimary,
    },
    title: {
      textStyle: {
        fontFamily: '"Newsreader", "Playfair Display", Georgia, serif',
        color: EDITORIAL_TOKENS.textPrimary,
        fontWeight: 500,
      },
      subtextStyle: {
        color: EDITORIAL_TOKENS.textSecondary,
      },
    },
    tooltip: {
      appendToBody: true,
      confine: true,
      backgroundColor: EDITORIAL_TOKENS.bgCard,
      borderColor: EDITORIAL_TOKENS.borderWarm,
      borderWidth: 1,
      padding: [10, 14],
      textStyle: {
        color: EDITORIAL_TOKENS.textPrimary,
        fontSize: 12,
      },
      extraCssText:
        "box-shadow: none; border-radius: 10px; font-variant-numeric: tabular-nums;",
    },
    categoryAxis: {
      axisLine: { lineStyle: { color: EDITORIAL_TOKENS.borderWarm } },
      axisTick: { show: false },
      axisLabel: { color: EDITORIAL_TOKENS.textSecondary, fontSize: 11 },
      splitLine: { show: false },
    },
    valueAxis: {
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: EDITORIAL_TOKENS.textSecondary, fontSize: 11 },
      splitLine: { lineStyle: { color: EDITORIAL_TOKENS.borderWarm, type: "dashed" } },
    },
    legend: {
      textStyle: { color: EDITORIAL_TOKENS.textSecondary, fontSize: 12 },
    },
  });
  themeRegistered = true;
}
