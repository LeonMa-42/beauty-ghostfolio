import { useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts";
import {
  EDITORIAL_ECHARTS_THEME_NAME,
  ensureEditorialThemeRegistered,
} from "@/lib/echartsTheme";
import { useIsMobile } from "@/hooks/useIsMobile";
import { cn } from "@/lib/utils";

interface EChartBoxProps {
  option: echarts.EChartsCoreOption;
  className?: string;
  height?: number | string;
  onEvents?: Record<string, (params: any) => void>;
}

/**
 * 全站统一 Apache ECharts 容器组件：
 * - 自动注册暖调编辑部主题与 ResizeObserver 自适应
 * - 强制开启 Tooltip confine: true，防止小屏裁切
 * - 移动端禁用会干扰页面垂直滚动的 roam/dataZoom 手势，并设置 touch-action: pan-y
 */
export function EChartBox({
  option,
  className,
  height = 360,
  onEvents,
}: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const isMobile = useIsMobile();

  const normalizedOption = useMemo<echarts.EChartsCoreOption>(() => {
    const base: any = { ...option };

    // 强制所有图表 Tooltip confine: true
    if (base.tooltip) {
      if (Array.isArray(base.tooltip)) {
        base.tooltip = base.tooltip.map((t: any) => ({
          ...t,
          confine: true,
        }));
      } else {
        base.tooltip = {
          ...base.tooltip,
          confine: true,
        };
      }
    } else {
      base.tooltip = { confine: true };
    }

    // 移动端禁用干扰垂直滚动的手势缩放
    if (isMobile) {
      if (Array.isArray(base.series)) {
        base.series = base.series.map((s: any) =>
          s && typeof s === "object" ? { ...s, roam: false } : s
        );
      }
      if (Array.isArray(base.dataZoom)) {
        base.dataZoom = base.dataZoom.map((dz: any) =>
          dz && dz.type === "inside"
            ? { ...dz, disabled: true, zoomOnMouseWheel: false, moveOnMouseMove: false }
            : dz
        );
      }
    }

    return base;
  }, [option, isMobile]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensureEditorialThemeRegistered();
    const chart = echarts.init(el, EDITORIAL_ECHARTS_THEME_NAME, {
      renderer: "canvas",
    });
    instanceRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    chart.setOption(normalizedOption, { notMerge: true, lazyUpdate: true });
  }, [normalizedOption]);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart || !onEvents) return;
    Object.entries(onEvents).forEach(([evt, handler]) => {
      chart.off(evt);
      chart.on(evt, handler);
    });
    return () => {
      Object.keys(onEvents).forEach((evt) => {
        chart.off(evt);
      });
    };
  }, [onEvents]);

  return (
    <div
      ref={containerRef}
      style={{
        height: typeof height === "number" ? `${height}px` : height,
        touchAction: isMobile ? "pan-y" : undefined,
      }}
      className={cn("w-full", className)}
    />
  );
}
