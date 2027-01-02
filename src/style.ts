/* The style of a space: what it is made of, and how the window wears it. */
import { Platform } from "obsidian";
import type { App } from "obsidian";
import { drawersOf, setGlass } from "./internals.ts";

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
	/* The notes take on a trace of the color too, unless this is false. */
	notes?: boolean;
}

/* Where picking starts: gray, so that no color looks picked before one is. It has some
   tint, so that the first color shows at once. */
export const FIRST_STYLE: SpaceStyle = { hue: 291, vivid: 0, dots: 1, spread: 45, tint: 30, translucency: 0, grain: 0 };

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

/* What a new space starts with: the accent farthest from the colors of the other spaces.
   Each of those pushes away, and more so from near, so that even with more spaces than
   accents all are used evenly. The first of all is purple, where the wheel starts. */
export function nextStyle(styles: (SpaceStyle | undefined)[]): SpaceStyle {
	const seen = styles.flatMap((style) => (style?.tint ? huesOf(style) : []));
	const others = seen.length ? seen : [FIRST_STYLE.hue + 180];
	const apart = (a: number, b: number) => 180 - Math.abs(180 - (Math.abs(a - b) % 360));
	const push = ({ hue }: { hue: number }) => others.reduce((sum, other) => sum + 1 / (1 + apart(hue, other)), 0);
	const [, ...accents] = FLEXOKI;
	const { hue, vivid } = accents.reduce((best, accent) => (push(accent) < push(best) ? accent : best));
	return { ...FIRST_STYLE, hue, vivid };
}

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
function blendOf(style: SpaceStyle): [hue: number, vivid: number][] {
	const { vivid } = style;
	const [main, next = main, other] = huesOf(style);
	if (other !== undefined) return [other, main, next].map((hue) => [hue, vivid]);
	const around = Math.min(1, (180 - Math.abs(next - main)) / 70);
	return [[main, vivid], [(main + next) / 2, vivid * around], [next, vivid]];
}

/* A style as the window wears it, or anything on the way from one to another. */
export interface Look {
	/* The start, middle and end of the sheet, as it is seen when solid. */
	solids: string[];
	/* What the text takes on. */
	ink: string;
	/* All that is a number, by the names that styles.css has for them. */
	amounts: Record<string, number>;
	/* The theme's own, as with no style or one that shows nothing. */
	bare: boolean;
}

/* No style is nothing of everything, which is where a style fades to. */
const BARE: SpaceStyle = { ...FIRST_STYLE, tint: 0 };

export function lookOf(style = BARE): Look {
	const { tint, translucency, grain, notes } = style;
	const blended = blendOf(style);
	const colors = blended.map(([hue, vivid]) => colorOf(hue, vivid));
	const [hue, vivid] = blended[1];
	/* All of the trace once the frame has a clear color. A paler frame goes with paler notes. */
	const tinge = notes === false ? 0 : Math.min(1, (vivid / 50) * (tint / 50));
	const angle = (hue * Math.PI) / 180;
	/* At most it is as much as the paper of Flexoki has, which is yellow. The eye takes that
	   for paper, and blue for a color, so the farther from yellow the less. */
	const trace = tinge * (0.012 + 0.004 * Math.cos(angle - (95 * Math.PI) / 180));
	const bare = !tint && !translucency && !grain;
	const solid = (color: string) =>
		bare ? "var(--sidebar-spaces-base)" : `oklch(from color-mix(in oklab, var(--sidebar-spaces-base), ${color} calc(${tint / 100} * var(--sidebar-spaces-deepest))) var(--sidebar-spaces-level) c h)`;
	/* What the trace adds to the color of the notes, in oklab. */
	const [a, b] = [trace * Math.cos(angle), trace * Math.sin(angle)];
	const amounts = { translucency: translucency / 100, grain: grain / 100, tinge, "tinge-a": a, "tinge-b": b };
	return { solids: colors.map(solid), ink: `${colors[1]} ${tint / 4}%`, amounts, bare };
}

/* Straight from one to the other, `onward` from 0 to 1. It blends what is seen: blending
   what it is made of would show the hue of a space that has no tint. */
export function blend(from: Look, to: Look, onward: number): Look {
	if (onward <= 0) return from;
	if (onward >= 1) return to;
	return {
		solids: from.solids.map((solid, i) => `color-mix(in oklab, ${solid}, ${to.solids[i]} ${onward * 100}%)`),
		ink: to.ink,
		amounts: Object.fromEntries(Object.entries(from.amounts).map(([name, amount]) => [name, amount + (to.amounts[name] - amount) * onward])),
		bare: from.bare && to.bare,
	};
}

/* What shows the sheet on a desktop, and the notes, which change with it. On mobile only the
   drawers do. */
const SHEET = ".app-container, .titlebar, .status-bar, .workspace-split.mod-root";

/* Puts one look on the sheet and one on the text. The sheet changes all the way from a
   space to the next, so its look is only on the few elements that show it. What is on
   the body goes down to all of the page, which takes longer than a frame: that is for
   the text, once per space, and styles.css has it fade. */
export function wearStyle(app: App, sheet?: Look, text = sheet, glass = false): void {
	const { body } = app.workspace.containerEl.doc;
	const worn = sheet?.bare ? undefined : sheet;
	body.toggleClass("sidebar-spaces-styled", !!worn);
	body.toggleClass("sidebar-spaces-inked", !!worn && !text?.bare);
	body.toggleClass("sidebar-spaces-tinged", !!worn?.amounts.tinge);
	put(body, worn && text);
	const sheetEls = Platform.isMobile ? drawersOf(app) : body.querySelectorAll<HTMLElement>(SHEET);
	sheetEls.forEach((el) => put(el, worn));
	setGlass(app, glass && !!worn);
}

/* With no look, all of it is taken off. */
function put(el: HTMLElement, look?: Look): void {
	const { solids, ink, amounts } = look ?? lookOf();
	const [start, middle, end] = solids;
	for (const [name, value] of Object.entries({ "solid-start": start, "solid-middle": middle, "solid-end": end, ink, ...amounts })) {
		const prop = `--sidebar-spaces-${name}`;
		const worn = look ? String(value) : "";
		if (el.style.getPropertyValue(prop) !== worn) el.style.setProperty(prop, worn);
	}
}
