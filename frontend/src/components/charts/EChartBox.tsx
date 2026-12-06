import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import {
  EDITORIAL_ECHARTS_THEME_NAME,
  ensureEditorialThemeRegistered,
} from "@/lib/echartsTheme";
import { cn } from "@/lib/utils";

interface EChartBoxProps {
  option: echarts.EChartsCoreOption;
  className?: string;
  height?: number | string;
  onEvents?: Record<string, (params: any) => void>;
}

/**
 * 全站统一 Apache ECharts 容器组件（自动注册暖调编辑部主题与 ResizeObserver 自适应）
 */
export function EChartBox({
  option,
  className,
  height = 360,
  onEvents,
}: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensureEditorialThemeRegistered();
    const chart = echarts.init(el, EDITORIAL_ECHARTS_THEME_NAME, { renderer: "canvas" });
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
    chart.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option]);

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
      style={{ height: typeof height === "number" ? `${height}px` : height }}
      className={cn("w-full", className)}
    />
  );
}
