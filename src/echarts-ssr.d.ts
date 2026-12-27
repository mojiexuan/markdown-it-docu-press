// ECharts' index.d.ts uses an extensionless export assignment under NodeNext.
// Keep only the SVG SSR surface consumed here, out of our public declarations.
export function init(dom: null, theme: string, options: {
  renderer: "svg"; ssr: true; width: number; height: number;
}): {
  setOption(options: Record<string, unknown>): void;
  renderToSVGString(): string;
  dispose(): void;
};
