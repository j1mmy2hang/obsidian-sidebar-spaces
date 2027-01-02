/* What a card says of a note besides its name. Pure: no DOM and no Obsidian
   runtime, so it can be tested on its own. */
import type { EmbedCache, SectionCache } from "obsidian";

/* More than two lines hold in the widest sidebar. */
const LONGEST = 400;
const PROSE = new Set(["paragraph", "list", "blockquote", "callout"]);

/* Whether a note has words to show, as far as can be known before its text is read. One
   with nothing but embeds has none. */
export function hasProse(sections: SectionCache[] = [], embeds: Pick<EmbedCache, "position">[] = []): boolean {
	return sections.some(({ type, position: { start, end } }) => {
		if (!PROSE.has(type)) return false;
		const inside = embeds.filter(({ position }) => position.start.offset >= start.offset && position.end.offset <= end.offset);
		const embedded = inside.reduce((sum, { position }) => sum + position.end.offset - position.start.offset, 0);
		/* A line break or a space stands between two embeds. */
		return end.offset - start.offset - embedded >= Math.max(inside.length, 1);
	});
}

/* The first words of a note, without its properties, headings, code and tables. Obsidian
   has already found where each part is. */
export function previewOf(text: string, sections: Pick<SectionCache, "type" | "position">[] = []): string {
	let preview = "";
	for (const { type, position } of sections) {
		if (!PROSE.has(type)) continue;
		const { start, end } = position;
		/* A list can be as long as the note; twice what is shown leaves room for its marks. */
		preview = `${preview} ${plain(text.slice(start.offset, Math.min(end.offset, start.offset + 2 * LONGEST)))}`.trim();
		if (preview.length >= LONGEST) break;
	}
	return preview.slice(0, LONGEST);
}

/* Markdown as it reads, in one line. */
function plain(markdown: string): string {
	return markdown
		.replace(/%%[^]*?(?:%%|$)|<!--[^]*?(?:-->|$)/g, "")
		.replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)|\[\^[^\]]*\]/g, "")
		.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^[ \t]*(?:>[ \t]?)+/gm, "")
		.replace(/^\[![^\]]*\][+-]?[ \t]*/gm, "")
		.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/gm, "")
		.replace(/<\/?[a-z][^>]*>/gi, "")
		.replace(/[ \t]\^[\w-]+$/gm, "")
		.replace(/\*\*|__|~~|==|`/g, "")
		/* No lookbehind: older iPhones cannot load a script that has one. */
		.replace(/(^|[^\w*\\])([*_])(?=\S)(.*?\S)\2(?![\w*])/gm, "$1$3")
		.replace(/\\([^\w\s])/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
}

const DAY_MS = 24 * 60 * 60 * 1000;
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const date = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" });
const month = new Intl.DateTimeFormat(undefined, { month: "long" });

/* Rounded, as a day with a clock change is an hour longer or shorter. */
const daysAgo = (time: number, now: number) => Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / DAY_MS);

/* The heading that a date goes under. */
export function periodOf(time: number, now: number): string {
	const days = daysAgo(time, now);
	if (days <= 0) return "Today";
	if (days === 1) return "Yesterday";
	if (days < 7) return "Previous 7 days";
	if (days < 30) return "Previous 30 days";
	const year = new Date(time).getFullYear();
	return year === new Date(now).getFullYear() ? month.format(time) : String(year);
}

/* The nearer, the finer: a time, a day of the week, and then a date. */
export function dateOf(time: number, now: number, underHeading = false): string {
	const days = daysAgo(time, now);
	if (days === 1 && !underHeading) return "Yesterday";
	if (days === 0 || days === 1) return clock.format(time);
	return (days > 1 && days < 7 ? weekday : date).format(time);
}
