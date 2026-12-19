import type { HtmlRenderTheme } from "@t3tools/shared/htmlRender";

// Stock surfaces sit almost on the page background. Answers use --card for cards
// on the page and --secondary for both main cards and chips on cards, so --card
// gets a light tint and --secondary a stronger one. Each value is how far the
// surface is pulled from the background toward the text.
const SURFACE_STRENGTH = {
  light: { "--card": 0.03, "--secondary": 0.1, "--muted": 0.1 },
  dark: { "--card": 0.04, "--secondary": 0.12, "--muted": 0.12 },
} as const;

// Answers tint cards with only 11-20 % of these, so brighter hues keep the tints from looking washed out.
const STATUS_COLORS = {
  light: {
    "--success": "#00c27a",
    "--destructive": "#ff2238",
    "--warning": "#ff9500",
    "--info": "#2b7bff",
  },
  dark: {
    "--success": "#10d98a",
    "--destructive": "#ff3b4d",
    "--warning": "#ffa31a",
    "--info": "#3d8bff",
  },
} as const;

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
  return {
    ...theme,
    variables: {
      ...theme.variables,
      ...STATUS_COLORS[theme.appearance],
      ...Object.fromEntries(
        Object.entries(SURFACE_STRENGTH[theme.appearance]).map(([name, amount]) => [
          name,
          mix(background, foreground, amount),
        ]),
      ),
    },
  };
}
