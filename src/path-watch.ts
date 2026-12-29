/* Some files and folders, for as long as this is loaded: hands over those that
   exist, now and again whenever one of them, or something in one, is made, moved
   or deleted; and edited, if that matters. */
import { Component, debounce } from "obsidian";
import type { App, TAbstractFile } from "obsidian";

export class PathWatch extends Component {
	constructor(
		private app: App,
		private paths: string[],
		private edits: boolean,
		private onFound: (found: TAbstractFile[]) => void,
	) {
		super();
	}

	onload(): void {
		const { vault } = this.app;
		/* Moving a folder reports every file in it; one redraw is enough. */
		const later = debounce(() => this.read(), 20);
		/* Obsidian still hands the event of the moment to a listener that was just
		   removed, so one let go during a rename has to know to stay silent. */
		let live = true;
		this.register(() => {
			live = false;
			later.cancel();
		});
		const inside = (path: string) => this.paths.some((own) => own === "/" || path === own || path.startsWith(`${own}/`));
		const changed = (file: TAbstractFile, old?: string) => {
			if (live && (inside(file.path) || (old && inside(old)))) later();
		};
		this.registerEvent(vault.on("create", (file) => changed(file)));
		this.registerEvent(vault.on("delete", (file) => changed(file)));
		this.registerEvent(vault.on("rename", changed));
		if (this.edits) this.registerEvent(vault.on("modify", (file) => changed(file)));
		this.read();
	}

	private read(): void {
		this.onFound(this.paths.map((path) => this.app.vault.getAbstractFileByPath(path)).filter((file) => file !== null));
	}
}
