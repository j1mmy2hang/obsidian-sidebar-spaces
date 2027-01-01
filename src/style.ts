/* The style of a space: what it is made of, and how the window wears it. */
import type { App } from "obsidian";
import { setGlass } from "./internals.ts";

/* Angles are in degrees, amounts in percent. */
export interface SpaceStyle {
	hue: number;
	vivid: number;
	/* One color, or a blend of two or three. The others keep this far from the hue. */
	dots: number;
	spread: number;
	/* How much of the color is in the frame. */
	tint: number;
	/* How much of the desktop shows through it. */
	translucency: number;
	/* How much it looks like frosted glass. */
	grain: number;
}

export const FIRST_STYLE: SpaceStyle = { hue: 291, vivid: 55, dots: 1, spread: 45, tint: 30, translucency: 0, grain: 0 };

/* The accents of Flexoki, by Steph Ango, and its paper. */
export const FLEXOKI = [
	{ name: "Paper", color: "#B7B5AC", hue: 96, vivid: 6 },
	{ name: "Red", color: "#D14D41", hue: 28, vivid: 85 },
	{ name: "Orange", color: "#DA702C", hue: 49, vivid: 77 },
	{ name: "Yellow", color: "#D0A215", hue: 87, vivid: 73 },
	{ name: "Green", color: "#879A39", hue: 119, vivid: 62 },
	{ name: "Cyan", color: "#3AA99F", hue: 187, vivid: 50 },
	{ name: "Blue", color: "#4385BE", hue: 247, vivid: 55 },
	{ name: "Purple", color: "#8B7EC8", hue: 291, vivid: 55 },
	{ name: "Magenta", color: "#CE5D97", hue: 350, vivid: 78 },
];

/* Yellow is at its best light and blue darker, so the lightness goes with the hue,
   but less so near gray, which is the same whatever the hue. */
export function colorOf(hue: number, vivid: number): string {
	const lightness = 0.7 + 0.1 * Math.cos(((hue - 100) * Math.PI) / 180) * Math.min(1, vivid / 50);
	return `oklch(${lightness.toFixed(3)} ${(vivid * 0.002).toFixed(3)} ${hue})`;
}

/* The hues of the dots, the main one first. */
export function huesOf({ hue, dots, spread }: SpaceStyle): number[] {
	return [hue, hue + spread, hue - spread].slice(0, dots);
}

/* The start, middle and end of the blend. Between two colors its way goes around the
   wheel: straight across, it would pass through gray. Only for opposite ones it does,
   as either way around is as short. */
function blendOf(style: SpaceStyle): string[] {
	const { vivid } = style;
	const [main, next = main, other] = huesOf(style);
	if (other !== undefined) return [other, main, next].map((hue) => colorOf(hue, vivid));
	const around = Math.min(1, (180 - Math.abs(next - main)) / 70);
	return [colorOf(main, vivid), colorOf((main + next) / 2, vivid * around), colorOf(next, vivid)];
}

/* A style as the window wears it, or anything on the way from one to another. */
export interface Look {
	/* The start, middle and end of the sheet, as it is seen when solid. */
	solids: string[];
	/* What the text takes on. */
	ink: string;
	translucency: number;
	grain: number;
	/* The theme's own. */
	bare?: boolean;
}

/* No style is nothing of everything, which is where a style fades to. */
const BARE: SpaceStyle = { ...FIRST_STYLE, tint: 0 };

export function lookOf(style = BARE): Look {
	const { tint, translucency, grain } = style;
	const colors = blendOf(style);
	const solid = (color: string) =>
		`oklch(from color-mix(in oklab, var(--sidebar-spaces-base), ${color} calc(${tint / 100} * var(--sidebar-spaces-deepest))) var(--sidebar-spaces-level) c h)`;
	return { solids: colors.map(solid), ink: `${colors[1]} ${tint / 4}%`, translucency: translucency / 100, grain: grain / 100, bare: style === BARE };
}

/* Straight from one to the other, `onward` from 0 to 1. It blends what is seen: blending
   what it is made of would show the hue of a space that has no tint. */
export function blend(from: Look, to: Look, onward: number): Look {
	if (onward <= 0) return from;
	if (onward >= 1) return to;
	const mix = (a: number, b: number) => a + (b - a) * onward;
	return {
		solids: from.solids.map((solid, i) => `color-mix(in oklab, ${solid}, ${to.solids[i]} ${onward * 100}%)`),
		ink: to.ink,
		translucency: mix(from.translucency, to.translucency),
		grain: mix(from.grain, to.grain),
	};
}

/* What shows the sheet. On mobile that is the drawer. */
const SHEET = ".app-container, .titlebar, .status-bar, .workspace-drawer, .workspace-drawer-inner";

/* Puts one look on the sheet and one on the text. The sheet changes all the way from a
   space to the next, so its look is only on the few elements that show it. What is on
   the body goes down to all of the page, which takes longer than a frame: that is for
   the text, once per space. */
export function wearStyle(app: App, sheet?: Look, text = sheet, glass = false): void {
	const { body } = app.workspace.containerEl.doc;
	const worn = sheet?.bare ? undefined : sheet;
	body.toggleClass("sidebar-spaces-styled", !!worn);
	put(body, worn && text);
	body.querySelectorAll<HTMLElement>(SHEET).forEach((el) => put(el, worn));
	setGlass(app, glass && !!worn);
}

function put(el: HTMLElement, look?: Look): void {
	const [start, middle, end] = look?.solids ?? [];
	const { ink, translucency, grain } = look ?? {};
	for (const [name, value = ""] of Object.entries({ "solid-start": start, "solid-middle": middle, "solid-end": end, ink, translucency, grain })) {
		const prop = `--sidebar-spaces-${name}`;
		if (el.style.getPropertyValue(prop) !== String(value)) el.style.setProperty(prop, String(value));
	}
}
