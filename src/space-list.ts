/* One space's list of folders and notes.

   It draws only the rows near the window, each placed by a transform, so a
   space over ten thousand notes costs the same as one over ten. It wears the
   File Explorer's own classes, so themes style it without knowing about it. */
import { Component, Keymap, Menu, normalizePath, Notice, requireApiVersion, setIcon, TFile, TFolder } from "obsidian";
import type { App, TAbstractFile } from "obsidian";
import { dragManager, isListed } from "./internals.ts";
import { buildRows, folderId } from "./tree.ts";
import type { Content, Row } from "./tree.ts";

export const HOVER_SOURCE = "sidebar-spaces";
const OVERSCAN_PX = 300;
const MOVE_MS = 200;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";
const EXPAND_ON_DRAG_MS = 750;

interface Drawn {
	el: HTMLElement;
	selfEl: HTMLElement;
	row: Row;
	look: string;
}

export class SpaceList extends Component {
	readonly scrollEl: HTMLElement;
	private sizerEl: HTMLElement;
	private emptyEl: HTMLElement;
	private probeEl: HTMLElement;
	/* The row after the last of a handpicked list, seen when pointed at. */
	readonly addEl: HTMLElement;
	private rowHeight = 0;

	private content: Content | null = null;
	private rows: Row[] = [];
	private tops: number[] = [];
	private drawn = new Map<string, Drawn>();
	private toggled: Set<string>;
	private focused: string | null = null;
	private renaming: string | null = null;
	private renameNext: TAbstractFile | null = null;

	/* `storageKey` remembers which folders are open, on this device. `picking`
	   is for a handpicked space: its part of a pick's menu, and its "Add note or folder". */
	constructor(
		private app: App,
		parentEl: HTMLElement,
		private storageKey?: string,
		private picking?: { addMenuItems(menu: Menu, file: TAbstractFile): void; add(): void },
	) {
		super();
		const saved: unknown = storageKey ? app.loadLocalStorage(storageKey) : null;
		this.toggled = new Set(Array.isArray(saved) ? (saved as string[]) : []);

		this.scrollEl = parentEl.createDiv({ cls: "nav-files-container sidebar-spaces-list", attr: { tabindex: "0", role: "tree" } });
		this.emptyEl = this.scrollEl.createDiv({ cls: "sidebar-spaces-empty" });
		this.emptyEl.hide();
		this.sizerEl = this.scrollEl.createDiv({ cls: "sidebar-spaces-sizer" });
		this.probeEl = this.sizerEl.createDiv({ cls: "tree-item nav-file sidebar-spaces-row sidebar-spaces-probe", attr: { "aria-hidden": "true" } });
		this.probeEl.createDiv("tree-item-self nav-file-title").createDiv({ cls: "tree-item-inner", text: "x" });
		this.addEl = this.scrollEl.createDiv({ cls: "tree-item-self nav-file-title is-clickable sidebar-spaces-add", attr: { role: "button", tabindex: "0" } });
		setIcon(this.addEl.createDiv("sidebar-spaces-add-icon"), "lucide-plus");
		this.addEl.createDiv({ cls: "tree-item-inner", text: "Add note or folder" });
		this.addEl.hide();
	}

	onload(): void {
		const { app, scrollEl, sizerEl } = this;
		this.registerEvent(app.workspace.on("file-open", () => this.draw()));
		this.registerEvent(app.workspace.on("css-change", () => this.measure()));
		this.registerEvent(app.vault.on("rename", (file, old) => this.onRename(file, old)));
		const resizer = new ResizeObserver(() => this.measure());
		resizer.observe(scrollEl);
		resizer.observe(this.probeEl);
		this.register(() => resizer.disconnect());
		this.register(() => scrollEl.remove());

		this.registerDomEvent(scrollEl, "scroll", () => this.draw(), { passive: true });
		this.registerDomEvent(scrollEl, "keydown", (evt) => this.onKey(evt));
		this.registerDomEvent(scrollEl, "blur", () => this.focus(null));
		this.registerDomEvent(sizerEl, "click", (evt) => this.onClick(evt));
		this.registerDomEvent(sizerEl, "auxclick", (evt) => {
			if (evt.button === 1) this.onClick(evt);
		});
		this.registerDomEvent(scrollEl, "contextmenu", (evt) => this.onContextMenu(evt));
		this.registerDomEvent(sizerEl, "mouseover", (evt) => {
			const hit = this.hit(evt);
			if (hit?.row.kind !== "file") return;
			app.workspace.trigger("hover-link", {
				event: evt,
				source: HOVER_SOURCE,
				hoverParent: this,
				targetEl: hit.selfEl,
				linktext: hit.row.item.file.path,
			});
		});
		this.registerDomEvent(sizerEl, "dragstart", (evt) => this.onDragStart(evt));
		this.registerDomEvent(this.addEl, "click", () => this.picking?.add());
		this.registerDomEvent(this.addEl, "keydown", (evt) => {
			if (evt.key !== "Enter" && evt.key !== " ") return;
			evt.preventDefault();
			evt.stopPropagation();
			this.picking?.add();
		});
		this.handleDrops();
	}

	setContent(content: Content): void {
		this.content = content;
		this.rebuild();
		this.emptyEl.toggle(!this.rows.length);
		this.emptyEl.setText("No note");
		this.addEl.toggle(content.kind === "handpick" && !!this.picking);
		this.addEl.toggleClass("is-only", !this.rows.length);
	}

	/* Says why there is no list. */
	setProblem(message: string): void {
		this.content = null;
		this.rebuild();
		this.addEl.hide();
		this.emptyEl.setText(message);
		this.emptyEl.show();
	}

	/* The folder this space is, when it is one. */
	private get folder(): TFolder | null {
		return this.content?.kind === "folder" ? this.content.folder : null;
	}

	collapseAll(): void {
		for (const id of [...this.toggled]) if (id.startsWith("folder:")) this.toggled.delete(id);
		this.save();
		this.rebuild();
	}

	/* --- rows ------------------------------------------------------------- */

	private rebuild(): void {
		const before = new Map(this.rows.map((row, i) => [row.id, this.tops[i]]));
		const first = this.rows.length === 0;
		this.rows = this.content ? buildRows(this.content, this.toggled, (file) => isListed(this.app, file)) : [];
		/* With nothing to unfold, notes need not leave room for an arrow. */
		this.scrollEl.toggleClass("is-flat", this.rows.every((row) => row.kind === "file"));
		if (!this.rowHeight) this.readHeight();
		this.place();
		this.draw(first ? undefined : before);

		const wanted = this.renameNext;
		const row = wanted && this.rows.find((r) => fileOf(r) === wanted);
		if (row) {
			this.renameNext = null;
			this.reveal(row.id);
			this.startRename(row.id);
		}
	}

	private place(): void {
		this.tops = this.rows.map((_, i) => i * this.rowHeight);
		this.sizerEl.style.height = `${this.rows.length * this.rowHeight}px`;
	}

	/* The row height belongs to the theme and the note style, so it is read.
	   Says whether it changed; a list that is not laid out has none. */
	private readHeight(): boolean {
		const height = this.probeEl.getBoundingClientRect().height;
		if (!height || height === this.rowHeight) return false;
		this.rowHeight = height;
		return true;
	}

	private measure(): void {
		if (this.readHeight()) this.place();
		this.draw();
	}

	/* Draws the rows in the window. Given where rows were before, it slides
	   them from there, and fades in the ones that are new. */
	private draw(before?: Map<string, number>): void {
		if (!this.rowHeight) return;
		const top = this.scrollEl.scrollTop - this.sizerEl.offsetTop - OVERSCAN_PX;
		const bottom = top + this.scrollEl.clientHeight + 2 * OVERSCAN_PX;
		const clamp = (y: number) => Math.min(Math.max(y, top), bottom);
		const animate = before && !this.scrollEl.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const active = this.app.workspace.getActiveFile();

		let from = 0;
		for (let hi = this.rows.length; from < hi; ) {
			const mid = (from + hi) >> 1;
			if (this.tops[mid] < top) from = mid + 1;
			else hi = mid;
		}
		const keep = new Set<string>();
		for (let i = Math.max(0, from - 1); i < this.rows.length && this.tops[i] < bottom; i++) {
			const row = this.rows[i];
			const y = this.tops[i];
			keep.add(row.id);
			let item = this.drawn.get(row.id);
			if (!item) this.drawn.set(row.id, (item = this.create(row)));
			this.update(item, row, active);
			item.el.style.transform = `translateY(${y}px)`;
			if (!animate) continue;
			const old = before.get(row.id);
			if (old === undefined) item.el.animate({ opacity: [0, 1] }, { duration: MOVE_MS, easing: EASING });
			else if (old !== y) {
				item.el.animate(
					{ transform: [`translateY(${clamp(old)}px)`, `translateY(${y}px)`] },
					{ duration: MOVE_MS, easing: EASING },
				);
			}
		}
		for (const [id, item] of this.drawn) {
			if (keep.has(id) || id === this.renaming) continue;
			this.drawn.delete(id);
			if (!animate) {
				item.el.remove();
				continue;
			}
			item.el.addClass("is-leaving");
			const fade = item.el.animate({ opacity: [1, 0] }, { duration: MOVE_MS / 2, easing: "ease-out", fill: "forwards" });
			fade.onfinish = fade.oncancel = () => item.el.remove();
		}
	}

	private create(row: Row): Drawn {
		const el = this.sizerEl.createDiv({ cls: "tree-item sidebar-spaces-row", attr: { role: "treeitem" } });
		const selfEl = el.createDiv("tree-item-self is-clickable");
		el.dataset.id = row.id;
		return { el, selfEl, row, look: "" };
	}

	private update(item: Drawn, row: Row, active: TFile | null): void {
		item.row = row;
		if (row.id === this.renaming) return;
		const { el, selfEl } = item;
		selfEl.toggleClass("is-active", row.kind === "file" && row.item.file === active);
		selfEl.toggleClass("has-focus", row.id === this.focused);

		const title = row.kind === "file" ? row.item.title : row.kind === "folder" ? row.folder.name : row.label;
		const detail = row.kind === "file" ? row.item.detail : "";
		const look = JSON.stringify([title, detail, row.depth, row.kind !== "file" && row.open]);
		if (look === item.look) return;
		const redraw = !item.look || row.kind === "file";
		item.look = look;

		el.style.setProperty("--depth", String(row.depth));
		el.setAttr("aria-level", row.depth + 1);
		if (row.kind !== "file") {
			el.setAttr("aria-expanded", row.open);
			el.toggleClass("is-collapsed", !row.open);
			selfEl.querySelector(".collapse-icon")?.toggleClass("is-collapsed", !row.open);
		}
		/* An open or shut folder keeps its elements, so its arrow can turn. */
		if (!redraw) return;
		selfEl.empty();
		const file = fileOf(row);
		if (file) {
			selfEl.dataset.path = file.path;
			selfEl.draggable = !!dragManager(this.app);
		}
		if (row.kind !== "file") {
			selfEl.addClass("mod-collapsible");
			const arrowEl = selfEl.createDiv("tree-item-icon collapse-icon");
			setIcon(arrowEl, "right-triangle");
			arrowEl.toggleClass("is-collapsed", !row.open);
		}
		/* A group is dressed as a folder; only its colour is its own. */
		const kind = row.kind === "file" ? "nav-file" : "nav-folder";
		el.addClass(kind);
		selfEl.addClass(`${kind}-title`);
		el.toggleClass("sidebar-spaces-heading", row.kind === "heading");
		selfEl.createDiv({
			cls: `tree-item-inner ${kind}-title-content`,
			text: title,
		});
		if (detail) selfEl.createDiv({ cls: "sidebar-spaces-detail", text: detail });
		if (row.kind === "file" && row.item.file.extension !== "md") {
			selfEl.createDiv({ cls: "nav-file-tag", text: row.item.file.extension });
		}
	}

	private hit(evt: Event): Drawn | null {
		const el = (evt.target as HTMLElement).closest<HTMLElement>(".sidebar-spaces-row");
		return (el?.dataset.id && this.drawn.get(el.dataset.id)) || null;
	}

	private toggle(id: string): void {
		if (!this.toggled.delete(id)) this.toggled.add(id);
		this.save();
		this.rebuild();
	}

	private save(): void {
		if (this.storageKey) this.app.saveLocalStorage(this.storageKey, this.toggled.size ? [...this.toggled] : null);
	}

	/* An open folder stays open under its new name. */
	private onRename(file: TAbstractFile, old: string): void {
		if (!(file instanceof TFolder)) return;
		let changed = false;
		for (const id of [...this.toggled]) {
			if (id !== folderId(old) && !id.startsWith(folderId(old) + "/")) continue;
			this.toggled.delete(id);
			this.toggled.add(folderId(file.path) + id.slice(folderId(old).length));
			changed = true;
		}
		if (changed) this.save();
		this.rebuild();
	}

	/* --- opening ---------------------------------------------------------- */

	private onClick(evt: MouseEvent): void {
		const hit = this.hit(evt);
		if (!hit || hit.row.id === this.renaming || evt.defaultPrevented) return;
		evt.preventDefault();
		this.activate(hit.row, evt);
	}

	private activate(row: Row, evt: MouseEvent | KeyboardEvent): void {
		if (row.kind === "file") void this.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(row.item.file);
		else if (!("button" in evt) || evt.button === 0) this.toggle(row.id);
	}

	private onKey(evt: KeyboardEvent): void {
		if (this.renaming || evt.isComposing || !this.rows.length) return;
		const at = this.rows.findIndex((row) => row.id === this.focused);
		const row = this.rows[at];
		const go = (i: number) => {
			const next = this.rows[Math.min(Math.max(i, 0), this.rows.length - 1)];
			this.reveal(next.id);
			this.focus(next.id);
		};
		if (evt.key === "ArrowDown") go(at + 1);
		else if (evt.key === "ArrowUp") go(at < 0 ? this.rows.length - 1 : at - 1);
		else if (evt.key === "Home") go(0);
		else if (evt.key === "End") go(this.rows.length - 1);
		else if (!row) return;
		else if (evt.key === "Enter") this.activate(row, evt);
		else if (evt.key === "F2" && row.kind !== "heading") this.startRename(row.id);
		else if (evt.key === "ArrowRight") {
			if (row.kind !== "file" && !row.open) this.toggle(row.id);
			else go(at + 1);
		} else if (evt.key === "ArrowLeft") {
			if (row.kind !== "file" && row.open) this.toggle(row.id);
			else {
				let parent = at - 1;
				while (parent > 0 && (this.rows[parent].kind === "file" || this.rows[parent].depth >= row.depth)) parent--;
				go(parent);
			}
		} else return;
		evt.preventDefault();
	}

	private focus(id: string | null): void {
		this.focused = id;
		this.draw();
	}

	private reveal(id: string): void {
		const i = this.rows.findIndex((row) => row.id === id);
		if (i < 0) return;
		const { scrollEl, sizerEl } = this;
		const top = this.tops[i] + sizerEl.offsetTop;
		const bottom = top + this.rowHeight;
		if (top < scrollEl.scrollTop) scrollEl.scrollTop = top;
		else if (bottom > scrollEl.scrollTop + scrollEl.clientHeight) scrollEl.scrollTop = bottom - scrollEl.clientHeight;
		this.draw();
	}

	/* --- menu ------------------------------------------------------------- */

	private onContextMenu(evt: MouseEvent): void {
		const hit = this.hit(evt);
		if (hit?.row.id === this.renaming && hit) return;
		if (hit?.row.kind === "heading") return;
		evt.preventDefault();
		const { app } = this;
		const file = hit ? fileOf(hit.row) : this.folder;
		if (!file) return;
		const menu = new Menu();
		if (file instanceof TFolder) {
			menu.addItem((item) =>
				item
					.setSection("action-primary")
					.setTitle("New note")
					.setIcon("lucide-edit")
					.onClick((e) => void this.createNote(file, Keymap.isModEvent(e))),
			);
			menu.addItem((item) =>
				item
					.setSection("action-primary")
					.setTitle("New folder")
					.setIcon("lucide-folder-plus")
					.onClick(() => void this.createFolder(file)),
			);
		}
		if (hit) {
			menu.addItem((item) =>
				item
					.setSection("action")
					.setTitle("Rename...")
					.setIcon("lucide-edit-3")
					.onClick(() => this.startRename(hit.row.id)),
			);
			/* What is inside a picked folder was not itself picked. */
			if (this.content?.kind === "handpick" && hit.row.depth === 0) this.picking?.addMenuItems(menu, file);
			menu.setParentElement(hit.selfEl);
		}
		/* The File Explorer's own source name, so every item that Obsidian and
		   other plugins add there is here too. */
		app.workspace.trigger("file-menu", menu, file, "file-explorer-context-menu", null);
		menu.showAtMouseEvent(evt);
	}

	async createNote(parent: TFolder, where: ReturnType<typeof Keymap.isModEvent>): Promise<void> {
		const { fileManager, vault, workspace } = this.app;
		try {
			const file =
				requireApiVersion("1.16.0")
					? await fileManager.createNewNote({ parent })
					: await vault.create(this.freePath(parent, "Untitled", ".md"), "");
			await workspace.getLeaf(where).openFile(file, { active: true, state: { mode: "source" }, eState: { rename: "all" } });
		} catch (error) {
			new Notice(String(error));
		}
	}

	async createFolder(parent: TFolder): Promise<void> {
		try {
			const folder = await this.app.vault.createFolder(this.freePath(parent, "Untitled folder", ""));
			this.renameNext = folder;
			if (parent !== this.folder) this.toggled.add(folderId(parent.path));
			this.save();
			this.rebuild();
		} catch (error) {
			new Notice(String(error));
		}
	}

	private freePath(parent: TFolder, name: string, extension: string): string {
		const at = (n: number) => normalizePath(`${parent.path}/${name}${n ? ` ${n}` : ""}${extension}`);
		let n = 0;
		while (this.app.vault.getAbstractFileByPath(at(n))) n++;
		return at(n);
	}

	/* --- renaming in place ------------------------------------------------- */

	private startRename(id: string): void {
		const item = this.drawn.get(id);
		const file = item && fileOf(item.row);
		const titleEl = item?.selfEl.querySelector<HTMLElement>(".tree-item-inner");
		if (!item || !file || !titleEl || this.renaming) return;
		const { selfEl } = item;
		const name = file instanceof TFile ? file.basename : file.name;
		this.renaming = id;
		selfEl.addClass("is-being-renamed");
		selfEl.draggable = false;
		titleEl.setText(name);
		titleEl.contentEditable = "true";
		titleEl.focus();
		titleEl.win.getSelection()?.selectAllChildren(titleEl);

		const finish = async (save: boolean) => {
			if (this.renaming !== id) return;
			this.renaming = null;
			const typed = titleEl.getText().trim();
			selfEl.removeClass("is-being-renamed");
			/* Forget what was drawn, so the row is drawn again from the file. */
			item.look = "";
			if (save && typed && typed !== name) {
				const suffix = file instanceof TFile && file.extension ? `.${file.extension}` : "";
				const parent = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : "";
				try {
					if (/[\\/:]/.test(typed) || typed.startsWith(".")) throw new Error("A name cannot start with a dot or contain \\ / :");
					await this.app.fileManager.renameFile(file, normalizePath(`${parent}${typed}${suffix}`));
				} catch (error) {
					new Notice(error instanceof Error ? error.message : String(error));
				}
			}
			this.draw();
		};
		titleEl.addEventListener("keydown", (evt) => {
			evt.stopPropagation();
			if (evt.isComposing || (evt.key !== "Enter" && evt.key !== "Escape")) return;
			evt.preventDefault();
			void finish(evt.key === "Enter");
			this.scrollEl.focus();
		});
		titleEl.addEventListener("blur", () => void finish(true));
	}

	/* --- drag and drop ------------------------------------------------------ */

	private onDragStart(evt: DragEvent): void {
		const drag = dragManager(this.app);
		const hit = this.hit(evt);
		const file = hit && fileOf(hit.row);
		if (!drag || !hit || !file) return;
		drag.updateSource([hit.selfEl], "is-being-dragged");
		if (file instanceof TFolder) drag.onDragStart(evt, drag.dragFolder(evt, file));
		else if (file instanceof TFile) drag.onDragStart(evt, drag.dragFile(evt, file));
	}

	/* A note dropped on a folder moves there; on a note, beside it. A base has
	   no places in it, so nothing can be dropped there. Nor has the top level of
	   a handpicked space: its notes live all over the vault. */
	private handleDrops(): void {
		let over: string | null = null;
		let timer = 0;
		this.register(() => window.clearTimeout(timer));
		dragManager(this.app)?.handleDrop(this.scrollEl, (evt, source, hovering) => {
			if (!source || !this.content || this.content.kind === "base") return;
			const hit = this.hit(evt);
			const at = hit ? fileOf(hit.row) : this.folder;
			const target = at instanceof TFolder ? at : this.folder || hit?.row.depth ? at?.parent : null;
			const files = (source.files ?? [source.file]).filter((f): f is TAbstractFile => !!f);
			if (!target || !files.length) return;
			const id = hovering && hit?.row.kind === "folder" && !hit.row.open ? hit.row.id : null;
			if (id !== over) {
				over = id;
				window.clearTimeout(timer);
				if (id) {
					timer = window.setTimeout(() => {
						/* Forgotten once used, so a later drag can open it again. */
						over = null;
						if (!this.toggled.has(id)) this.toggle(id);
					}, EXPAND_ON_DRAG_MS);
				}
			}
			const moves = files.filter((f) => f.parent !== target && f !== target && !`${target.path}/`.startsWith(`${f.path}/`));
			if (!moves.length) return;
			if (!hovering) void this.move(moves, target);
			const result = {
				action: `Move into "${target.isRoot() ? this.app.vault.getName() : target.name}"`,
				dropEffect: "move" as const,
			};
			return hit?.row.kind === "folder" ? { ...result, hoverEl: hit.selfEl, hoverClass: "is-being-dragged-over" } : result;
		});
	}

	private async move(files: TAbstractFile[], target: TFolder): Promise<void> {
		for (const file of files) {
			const [name, suffix] = file instanceof TFile ? [file.basename, file.extension && `.${file.extension}`] : [file.name, ""];
			try {
				await this.app.fileManager.renameFile(file, this.freePath(target, name, suffix));
			} catch (error) {
				new Notice(String(error));
			}
		}
	}
}

function fileOf(row: Row): TAbstractFile | null {
	return row.kind === "file" ? row.item.file : row.kind === "folder" ? row.folder : null;
}
