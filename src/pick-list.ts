/* Choosing by hand: a search field over a list of notes and folders, each ticked
   on or off with a click. Every change counts at once. */
import { Platform, prepareFuzzySearch, setIcon, TFile, TFolder } from "obsidian";
import type { App, TAbstractFile } from "obsidian";
import { isListed } from "./internals.ts";

const RECENT = 10;
const MOST = 100;

export interface Option {
	path: string;
	name: string;
	place: string;
	icon: string;
}

export class PickList {
	private inputEl: HTMLInputElement;
	private countEl: HTMLElement;
	private listEl: HTMLElement;
	private all: Option[];
	private shown: { path: string; el: HTMLElement }[] = [];
	private at = -1;

	constructor(
		private app: App,
		el: HTMLElement,
		/* Read each time, since a rename can change them. */
		private picks: () => string[],
		private onChange: (picks: string[]) => unknown,
	) {
		this.all = allOptions(app);

		const panelEl = el.createDiv("sidebar-spaces-picks");
		const searchEl = panelEl.createDiv("sidebar-spaces-picks-search");
		setIcon(searchEl.createSpan("sidebar-spaces-pick-icon"), "lucide-search");
		this.inputEl = searchEl.createEl("input", {
			type: "text",
			placeholder: "Search notes and folders",
			attr: { spellcheck: "false" },
		});
		this.countEl = searchEl.createSpan("sidebar-spaces-picks-count");
		this.listEl = panelEl.createDiv({ cls: "sidebar-spaces-picks-list", attr: { role: "listbox", "aria-multiselectable": "true" } });
		/* A phone's keyboard leaves half the dialog, so the search goes to its top.
		   Again on typing, as the keyboard comes up a while after the focus. */
		const makeRoom = () => {
			if (Platform.isPhone) panelEl.scrollIntoView({ block: "start" });
		};
		this.inputEl.addEventListener("focus", makeRoom);
		this.inputEl.addEventListener("input", () => {
			this.search();
			makeRoom();
		});
		this.inputEl.addEventListener("keydown", (evt) => this.onKey(evt));
		/* The search keeps the focus, so typing can go on after a click. */
		this.listEl.addEventListener("mousedown", (evt) => evt.preventDefault());
		this.search();
	}

	/* The order is settled here and not on a tick, so that no row moves away from
	   under the pointer. */
	private search(): void {
		const query = this.inputEl.value.trim();
		const options = query ? this.matches(query) : this.resting();
		this.listEl.empty();
		this.listEl.scrollTop = 0;
		this.shown = options.map((option) => {
			const { path } = option;
			const el = this.listEl.createDiv({ cls: "sidebar-spaces-pick", attr: { role: "option" } });
			drawOption(el, option);
			setIcon(el.createSpan("sidebar-spaces-pick-tick"), "lucide-check");
			el.addEventListener("click", () => this.toggle(path));
			return { path, el };
		});
		if (!options.length) this.listEl.createDiv({ cls: "sidebar-spaces-empty", text: "Nothing found." });
		this.highlight(query && options.length ? 0 : -1);
		this.tick();
	}

	/* What is chosen, then what may be next. */
	private resting(): Option[] {
		const picks = this.picks();
		const chosen = picks.map((path) => {
			const file = this.app.vault.getAbstractFileByPath(path);
			return file ? option(file) : { path, name: path, place: "Not found", icon: "lucide-file-question" };
		});
		const others = this.all.filter(({ path }) => !picks.includes(path));
		return [...chosen, ...others.slice(0, MOST)];
	}

	/* A match in the name comes before one that needs the path. */
	private matches(query: string): Option[] {
		const match = prepareFuzzySearch(query);
		const found: { option: Option; inName: boolean; score: number }[] = [];
		for (const option of this.all) {
			const inName = match(option.name);
			const result = inName ?? match(option.path);
			if (result) found.push({ option, inName: !!inName, score: result.score });
		}
		found.sort((a, b) => Number(b.inName) - Number(a.inName) || b.score - a.score);
		return found.slice(0, MOST).map(({ option }) => option);
	}

	private toggle(path: string): void {
		const picks = this.picks();
		void this.onChange(picks.includes(path) ? picks.filter((other) => other !== path) : [...picks, path]);
		this.tick();
	}

	private tick(): void {
		const picks = new Set(this.picks());
		for (const { path, el } of this.shown) {
			el.toggleClass("is-picked", picks.has(path));
			el.setAttr("aria-selected", picks.has(path));
		}
		this.countEl.setText(picks.size ? `${picks.size} chosen` : "");
	}

	private highlight(at: number): void {
		this.shown[this.at]?.el.removeClass("is-highlighted");
		this.at = at;
		const el = this.shown[at]?.el;
		el?.addClass("is-highlighted");
		el?.scrollIntoView({ block: "nearest" });
	}

	private onKey(evt: KeyboardEvent): void {
		if (evt.isComposing) return;
		if (evt.key === "ArrowDown") this.highlight(Math.min(this.at + 1, this.shown.length - 1));
		else if (evt.key === "ArrowUp") this.highlight(Math.max(this.at - 1, 0));
		else if (evt.key === "Enter" && this.shown[this.at]) {
			this.toggle(this.shown[this.at].path);
			this.inputEl.select();
		} else return;
		evt.preventDefault();
	}
}

/* All that can be picked: the latest notes, as those are the likeliest, then the
   folders, where they are seen without a search, then every other note. */
export function allOptions(app: App): Option[] {
	const files = app.vault.getFiles().filter((file) => isListed(app, file));
	files.sort((a, b) => b.stat.mtime - a.stat.mtime);
	return [...files.slice(0, RECENT), ...app.vault.getAllFolders(), ...files.slice(RECENT)].map(option);
}

export function drawOption(el: HTMLElement, { name, place, icon }: Option): void {
	setIcon(el.createSpan("sidebar-spaces-pick-icon"), icon);
	el.createSpan({ cls: "sidebar-spaces-pick-name", text: name });
	if (place) el.createSpan({ cls: "sidebar-spaces-pick-place", text: place });
}

function option(file: TAbstractFile): Option {
	return {
		path: file.path,
		name: file instanceof TFile && file.extension === "md" ? file.basename : file.name,
		place: file.parent && !file.parent.isRoot() ? file.parent.path : "",
		icon: file instanceof TFolder ? "lucide-folder" : "lucide-file-text",
	};
}
