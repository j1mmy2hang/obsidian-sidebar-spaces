/* What the cards in sight say of their notes, besides the name. */
import { Component, debounce } from "obsidian";
import type { App, TFile } from "obsidian";
import { dateOf, hasProse, previewOf } from "./preview.ts";
import { timeOf } from "./tree.ts";
import type { Item, SortBy } from "./tree.ts";

/* The first words of a note, read when a card first asks for them. `onRead` tells when those
   asked for are there, and `onChange` when a note on a card was edited. */
export class Previews extends Component {
	private known = new WeakMap<TFile, string>();
	private asked = new WeakSet<TFile>();
	private queue: TFile[] = [];
	/* The notes on these cards. */
	private seen = new WeakSet<TFile>();

	constructor(
		private app: App,
		private onRead: () => void,
		private onChange: () => void,
	) {
		super();
	}

	onload(): void {
		/* Many notes can be indexed in a row. */
		const later = debounce(() => this.onChange(), 50);
		this.register(() => later.cancel());
		this.registerEvent(this.app.metadataCache.on("changed", (file, text, { sections }) => {
			if (!this.seen.has(file)) return;
			if (this.asked.has(file)) this.known.set(file, previewOf(text, sections));
			later();
		}));
	}

	/* How many lines the words take, of the two there are at most; two until they are read. */
	linesOf(file: TFile, fits: (words: string) => boolean): 0 | 1 | 2 {
		this.seen.add(file);
		const words = this.known.get(file);
		const cache = this.app.metadataCache.getFileCache(file);
		if (file.extension !== "md" || words === "" || !hasProse(cache?.sections, cache?.embeds)) return 0;
		return words !== undefined && fits(words) ? 1 : 2;
	}

	/* Empty for as long as it is being read. */
	of(file: TFile): string {
		if (!this.asked.has(file)) {
			this.asked.add(file);
			/* All that are asked for together are read together, and told of once. */
			if (this.queue.push(file) === 1) queueMicrotask(() => void this.read());
		}
		return this.known.get(file) ?? "";
	}

	private async read(): Promise<void> {
		const { metadataCache, vault } = this.app;
		await Promise.all(this.queue.splice(0).map(async (file) => {
			/* One that was deleted in the meantime has no words. */
			const text = await vault.cachedRead(file).catch(() => "");
			/* An edit in the meantime has brought something newer. */
			if (!this.known.has(file)) this.known.set(file, previewOf(text, metadataCache.getFileCache(file)?.sections));
		}));
		this.onRead();
	}
}

const ruler = createEl("canvas").getContext("2d");

/* How wide words are on one line, in the font of an element. */
export function widthOf(words: string, font: string): number {
	if (!ruler) return Infinity;
	ruler.font = font;
	return ruler.measureText(words).width;
}

/* When it was edited, or made if that is the order; then its subfolder, or its properties
   in a base; and its type if it is not a note. */
export function metaOf({ file, detail }: Item, sort?: SortBy): string {
	const time = timeOf(file, sort);
	const type = file.extension === "md" ? "" : file.extension.toUpperCase();
	return [dateOf(time ?? file.stat.mtime, Date.now(), time !== null), detail, type].filter(Boolean).join(" · ");
}
