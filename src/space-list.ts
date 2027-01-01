/* One space's list of folders and notes.

   It draws only the rows near the window, each placed by a transform, so a
   space over ten thousand notes costs the same as one over ten. It wears the
   File Explorer's own classes, so themes style it without knowing about it. */
import { Component, Keymap, Menu, normalizePath, Notice, requireApiVersion, setIcon, TFile, TFolder } from "obsidian";
import type { App, TAbstractFile } from "obsidian";
import { dragManager, isListed } from "./internals.ts";
import type { DropResult } from "./internals.ts";
import { buildRows, contains, folderId, toggledFor } from "./tree.ts";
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
	private rowHeight = 0;

	private content: Content | null = null;
	private rows: Row[] = [];
	private tops: number[] = [];
	private pins: string[] = [];
	/* How many rows are the pins and what is in them; they come first. */
	private pinCount = 0;
	/* How far down a drop still pins. */
	private pinsEnd = 0;
	private drawn = new Map<string, Drawn>();
	private toggled: Set<string>;
	private focused: string | null = null;
	private renaming: string | null = null;
	private renameNext: TAbstractFile | null = null;

	/* `storageKey` remembers which folders are open, on this device. `space` is
	   the one this shows: what it adds to a file's menu, where it keeps its pins,
	   and what it does when the rows change. */
	constructor(
		private app: App,
		parentEl: HTMLElement,
		private storageKey?: string,
		private space?: { addMenuItems(menu: Menu, file: TAbstractFile): void; savePins(pins: string[]): void; onRows(): void },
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
		this.handleDrops();
	}

	setContent(content: Content): void {
		this.content = content;
		this.rebuild();
		this.emptyEl.toggle(!this.rows.length);
		this.emptyEl.setText("No note");
	}

	setPins(pins: string[]): void {
		if (pins.join("\n") === this.pins.join("\n")) return;
		this.pins = pins;
		if (this.content) this.rebuild();
	}

	/* Says why there is no list. */
	setProblem(message: string): void {
		this.content = null;
		this.rebuild();
		this.emptyEl.setText(message);
		this.emptyEl.show();
	}

	/* The folder this space is, when it is one. */
	private get folder(): TFolder | null {
		return this.content?.kind === "folder" ? this.content.folder : null;
	}

	/* Whether any folder or group is open, or null when there is none. */
	get isOpen(): boolean | null {
		const folds = this.rows.filter((row) => row.kind !== "file");
		return folds.length ? folds.some((row) => row.open) : null;
	}

	toggleAll(): void {
		if (!this.content) return;
		this.toggled = toggledFor(this.content, !this.isOpen);
		this.save();
		this.rebuild();
	}

	/* --- rows ------------------------------------------------------------- */

	private rebuild(): void {
		const before = new Map(this.rows.map((row, i) => [row.id, this.tops[i]]));
		const first = this.rows.length === 0;
		const pins = this.pins.flatMap((path) => this.app.vault.getAbstractFileByPath(path) ?? []);
		this.rows = this.content ? buildRows(this.content, this.toggled, (file) => isListed(this.app, file), pins) : [];
		this.pinCount = this.rows.filter((row) => row.pinned).length;
		/* With nothing to unfold, notes need not leave room for an arrow. */
		this.scrollEl.toggleClass("is-flat", this.rows.every((row) => row.kind === "file"));
		this.space?.onRows();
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
		const { rowHeight, pinCount } = this;
		/* Room for the line between the pins and the rest. */
		const room = Math.round((rowHeight * 2) / 3);
		const gap = pinCount && pinCount < this.rows.length ? room : 0;
		/* With no pins yet, the top of the list is the place for them. */
		this.pinsEnd = pinCount ? pinCount * rowHeight + room : rowHeight / 2;
		this.tops = this.rows.map((_, i) => i * rowHeight + (i < pinCount ? 0 : gap));
		this.sizerEl.style.height = `${this.rows.length * rowHeight + gap}px`;
		this.sizerEl.setCssProps({ "--sidebar-spaces-pins-gap": `${gap}px` });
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
		el.toggleClass("is-below-pins", this.pinCount > 0 && row === this.rows[this.pinCount]);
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
		/* The new pins may come only after this, and until then it would be unpinned. */
		this.pins = this.pins.map((pin) => (pin === old ? file.path : pin));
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
			this.space?.addMenuItems(menu, file);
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
		if (file instanceof TFolder) drag.onDragStart(evt, drag.dragFolder(evt, file, this));
		else if (file instanceof TFile) drag.onDragStart(evt, drag.dragFile(evt, file, this));
	}

	/* A note dropped on a folder moves there; on a note, beside it. A base has
	   no places in it, so nothing can be dropped there. Nor has the top level of
	   a handpicked space: its notes live all over the vault. What is dropped among
	   the pins is pinned there, and a pin dropped below them is unpinned: it goes
	   back to its place in the list, and never moves on disk. */
	private handleDrops(): void {
		let over: string | null = null;
		let timer = 0;
		this.register(() => window.clearTimeout(timer));
		/* With the name above the list, as a drag to the top easily ends up there. */
		const dropEl = this.scrollEl.parentElement ?? this.scrollEl;
		dragManager(this.app)?.handleDrop(dropEl, (evt, source, hovering) => {
			if (!source || !this.content) return;
			const hit = this.hit(evt);
			const own = this.space && source.file && contains(this.content, source.file) ? source.file.path : null;
			/* Brought in from elsewhere, a pinned file is a file like any other. */
			const isPin = own !== null && source.source === this && this.pins.includes(own);
			const slot = own === null ? null : this.pinSlot(evt, isPin);
			const id = hovering && slot === null && !isPin && hit?.row.kind === "folder" && !hit.row.open ? hit.row.id : null;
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
			if (slot === null && !this.scrollEl.contains(evt.target as Node)) return;
			if (own !== null && (isPin || slot !== null)) return this.dropPin(own, slot, hovering);
			if (this.content.kind === "base") return;
			/* A pinned note is not where its folder is, so nothing goes beside it. */
			if (hit?.row.pinned && hit.row.kind === "file" && !hit.row.depth) return;
			const at = hit ? fileOf(hit.row) : this.folder;
			const target = at instanceof TFolder ? at : this.folder || hit?.row.depth ? at?.parent : null;
			const files = (source.files ?? [source.file]).filter((f): f is TAbstractFile => !!f);
			if (!target || !files.length) return;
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

	/* The row above which a drop here would pin: the nearest pin, or the first row
	   after them. Null where it would not. */
	private pinSlot(evt: DragEvent, isPin: boolean): number | null {
		const { rows, pinCount, rowHeight } = this;
		const top = evt.clientY - this.sizerEl.getBoundingClientRect().top;
		if (top >= this.pinsEnd) return null;
		const y = top / rowHeight;
		/* A pin only changes place. Anything else can also go into a folder, by the
		   middle of it or the rows in it. */
		const at = Math.floor(y);
		const over = at < Math.max(pinCount, 1) ? rows[at] : undefined;
		const isInside = !!over && (over.depth > 0 || (over.kind === "folder" && Math.abs(y - at - 0.5) < 0.25));
		if (isInside && !isPin) return null;
		let slot = pinCount;
		for (let i = 0; i < pinCount; i++) if (!rows[i].depth && Math.abs(i - y) < Math.abs(slot - y)) slot = i;
		return slot;
	}

	/* With no slot, it is unpinned. */
	private dropPin(path: string, slot: number | null, hovering: boolean): DropResult {
		const pins = this.pins.filter((pin) => pin !== path);
		const isNew = pins.length === this.pins.length;
		if (slot === null) {
			if (!hovering) this.space?.savePins(pins);
			return { action: "Unpin", dropEffect: "move" };
		}
		const from = (i: number) => this.rows.slice(i, this.pinCount).filter((row) => !row.depth).map((row) => fileOf(row)?.path);
		const next = from(slot).find((other) => other !== path);
		/* Right above or below itself it would not move, so there is nothing to show. */
		const shown = from(0);
		if (!isNew && next === shown[shown.indexOf(path) + 1]) return { dropEffect: "move" };
		if (!hovering) {
			pins.splice(next ? pins.indexOf(next) : pins.length, 0, path);
			this.space?.savePins(pins);
		}
		const isLast = slot > 0 && slot === this.pinCount;
		const hoverEl = this.drawn.get(this.rows[isLast ? slot - 1 : slot].id)?.el;
		return { action: isNew ? "Pin" : "Move here", dropEffect: "move", hoverEl, hoverClass: isLast ? "is-drop-below" : "is-drop-above" };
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
