// 两种构建都使用注册 v5 主题的同一 ECharts 实例。
import { init } from "echarts/index.js";
import "echarts/theme/v5.js";

function chartSvg(options: Record<string, unknown>, width: number, height: number) {
  const chart = init(null, "v5", { renderer: "svg", ssr: true, width, height });
  try {
    chart.setOption(options);
    return chart.renderToSVGString();
  } finally {
    chart.dispose();
  }
}


export function renderChart(options: Record<string, unknown>) {
  return `<div class="chart chart-pc chart-pc-light">${chartSvg(options, 800, 500)}</div>` +
    `<div class="chart chart-mobile chart-mobile-light">${chartSvg(options, 500, 800)}</div>`;
}
