/* The style of a space: what it is made of, and how the window wears it. */
import type { App } from "obsidian";
import { setGlass } from "./internals.ts";

/* The hue is in degrees, the rest in percent. */
export interface SpaceStyle {
	hue: number;
	vivid: number;
	/* How much of the color is in the frame. */
	tint: number;
	/* How much of the desktop shows through it. */
	translucency: number;
	/* How much it looks like frosted glass. */
	grain: number;
}

export const FIRST_STYLE: SpaceStyle = { hue: 285, vivid: 80, tint: 30, translucency: 0, grain: 0 };

/* Yellow is at its best light and blue darker, so the lightness goes with the hue. */
export function colorOf({ hue, vivid }: Pick<SpaceStyle, "hue" | "vivid">): string {
	const lightness = 0.7 + 0.1 * Math.cos(((hue - 100) * Math.PI) / 180);
	return `oklch(${lightness.toFixed(3)} ${(vivid * 0.002).toFixed(3)} ${hue})`;
}

/* Puts a style on the window, or a blend of two, `onward` from 0 to 1. Having none
   counts as nothing of everything, so it fades to the theme's own. */
export function wearStyle(app: App, from?: SpaceStyle, to?: SpaceStyle, onward = 0): void {
	const { body } = app.workspace.containerEl.doc;
	const next = onward ? to : undefined;
	const start = from ?? next;
	const end = next ?? from;
	const mix = (key: "tint" | "translucency" | "grain") => ((from?.[key] ?? 0) * (1 - onward) + (next?.[key] ?? 0) * onward) / 100;
	body.toggleClass("sidebar-spaces-styled", !!start);
	body.setCssProps({
		"--sidebar-spaces-color": start && end ? `color-mix(in oklab, ${colorOf(start)}, ${colorOf(end)} ${onward * 100}%)` : "",
		"--sidebar-spaces-tint": start ? String(mix("tint")) : "",
		"--sidebar-spaces-translucency": start ? String(mix("translucency")) : "",
		"--sidebar-spaces-grain": start ? String(mix("grain")) : "",
	});
	setGlass(app, mix("translucency") > 0);
}
