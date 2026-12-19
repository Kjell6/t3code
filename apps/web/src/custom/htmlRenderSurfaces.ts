import type { HtmlRenderTheme } from "@t3tools/shared/htmlRender";

// Answer pages draw their cards with these, and the stock values sit almost on
// the page background. Each is pulled this far from the background toward the text.
const SURFACE_STRENGTH = { light: 0.055, dark: 0.085 } as const;
const SURFACE_VARIABLES = ["--card", "--secondary", "--muted"] as const;

function parseHex(color: string | undefined): [number, number, number] | null {
  const match = color?.trim().match(/^#([0-9a-f]{6})$/i)?.[1];
  if (!match) return null;
  return [0, 2, 4].map((offset) => Number.parseInt(match.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function mix(from: [number, number, number], to: [number, number, number], amount: number) {
  return `#${from
    .map((value, index) => Math.round(value + (to[index]! - value) * amount))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`;
}

export function withStrongerSurfaces(theme: HtmlRenderTheme): HtmlRenderTheme {
  const background = parseHex(theme.variables["--background"]);
  const foreground = parseHex(theme.variables["--foreground"]);
  if (!background || !foreground) return theme;
  const surface = mix(background, foreground, SURFACE_STRENGTH[theme.appearance]);
  return {
    ...theme,
    variables: {
      ...theme.variables,
      ...Object.fromEntries(SURFACE_VARIABLES.map((name) => [name, surface])),
    },
  };
}
