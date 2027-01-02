/* What the cards in sight say of their notes, besides the name. */
import { Component, debounce } from "obsidian";
import type { App, TFile } from "obsidian";
import { dateOf, hasProse, previewOf } from "./preview.ts";
import { timeOf } from "./tree.ts";
import type { Item, SortBy } from "./tree.ts";

/* The first words of a note, read when a card first asks for them. `onRead` tells when there
   are new ones, and `onChange` when a note has words now and had none, or the reverse. */
export class Previews extends Component {
	private known = new WeakMap<TFile, string>();
	private asked = new WeakSet<TFile>();
	/* Whether each note had words when that was last asked. */
	private had = new WeakMap<TFile, boolean>();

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
			const had = this.had.get(file);
			/* A note on none of these cards. */
			if (had === undefined) return;
			if (this.asked.has(file)) this.known.set(file, previewOf(text, sections));
			if (this.hasText(file) === had) this.onRead();
			else later();
		}));
	}

	hasText(file: TFile): boolean {
		const cache = this.app.metadataCache.getFileCache(file);
		const has = file.extension === "md" && this.known.get(file) !== "" && hasProse(cache?.sections, cache?.embeds);
		this.had.set(file, has);
		return has;
	}

	/* Empty for as long as it is being read. */
	of(file: TFile): string {
		if (!this.asked.has(file)) {
			this.asked.add(file);
			void this.read(file);
		}
		return this.known.get(file) ?? "";
	}

	private async read(file: TFile): Promise<void> {
		const text = await this.app.vault.cachedRead(file);
		/* An edit in the meantime has brought something newer. */
		if (this.known.has(file)) return;
		const words = previewOf(text, this.app.metadataCache.getFileCache(file)?.sections);
		this.known.set(file, words);
		if (words) this.onRead();
		else this.onChange();
	}
}

/* When it was edited, or made if that is the order; then its subfolder, or its properties
   in a base; and its type if it is not a note. */
export function metaOf({ file, detail }: Item, sort?: SortBy): string {
	const time = timeOf(file, sort);
	const type = file.extension === "md" ? "" : file.extension.toUpperCase();
	return [dateOf(time ?? file.stat.mtime, Date.now(), time !== null), detail, type].filter(Boolean).join(" · ");
}
