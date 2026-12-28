/* A folder, for as long as this is loaded: hands it over now and again whenever
   something in it is made, moved or deleted. */
import { Component, debounce, TFolder } from "obsidian";
import type { App, TAbstractFile } from "obsidian";

export class FolderWatch extends Component {
	constructor(
		private app: App,
		private path: string,
		private onFolder: (folder: TFolder) => void,
		private onProblem: (message: string) => void,
	) {
		super();
	}

	onload(): void {
		const { vault } = this.app;
		/* Moving a folder reports every file in it; one redraw is enough. */
		const later = debounce(() => this.read(), 20);
		this.register(() => later.cancel());
		const inside = (path: string) => this.path === "/" || path === this.path || path.startsWith(`${this.path}/`);
		const changed = (file: TAbstractFile, old?: string) => {
			if (inside(file.path) || (old && inside(old))) later();
		};
		this.registerEvent(vault.on("create", (file) => changed(file)));
		this.registerEvent(vault.on("delete", (file) => changed(file)));
		this.registerEvent(vault.on("rename", changed));
		this.read();
	}

	private read(): void {
		const folder = this.app.vault.getAbstractFileByPath(this.path);
		if (folder instanceof TFolder) this.onFolder(folder);
		else this.onProblem(`The folder ${this.path} is missing.`);
	}
}
