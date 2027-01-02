/* One space's list of folders and notes, or the cards beside it.

   It draws only the rows near the window, each placed by a transform, so a
   space over ten thousand notes costs the same as one over ten. It wears the
   File Explorer's own classes, so themes style it without knowing about it. */
import { Component, Keymap, Menu, normalizePath, Notice, Platform, requireApiVersion, setIcon, TFile, TFolder } from "obsidian";
import type { App, TAbstractFile } from "obsidian";
import { metaOf, Previews, widthOf } from "./card.ts";
import { dragManager, isListed } from "./internals.ts";
import type { DropResult } from "./internals.ts";
import { buildCards, buildRows, contains, folderId, openedRow, titleOf, toggledFor } from "./tree.ts";
import type { Branch, Content, Layout, Row } from "./tree.ts";

export const HOVER_SOURCE = "sidebar-spaces";
/* Where the folder open beside a list is remembered, next to its folds. */
const openedKey = (storageKey: string) => `${storageKey}-opened`;
/* For a space that is gone. */
export function forgetFolds(app: App, storageKey: string): void {
	for (const key of [storageKey, openedKey(storageKey)]) app.saveLocalStorage(key, null);
}
/* A drop this far below the pins still pins. */
const PINS_REACH_PX = 12;
const OVERSCAN_PX = 300;
const MOVE_MS = 200;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";
const EXPAND_ON_DRAG_MS = 750;

/* The space a list shows: what it adds to a file's menu, where it keeps its pins, and
   what it does when the rows change, or a folder or group is opened beside the list, by
   the keyboard or not. `onLeave` is for the cards, when the keyboard goes back. */
export interface SpaceHooks {
	addMenuItems(menu: Menu, file: TAbstractFile): void;
	savePins?(pins: string[]): void;
	onRows?(): void;
	onOpen?(byKey: boolean): void;
	onLeave?(byKey: boolean): void;
}

/* Among cards, one can have a single line of words or none, a date stands above its own, and a
   pin is a row as in a list, where all are as high as that. */
const SHAPES = ["row", "line", "short", "date", "pin"] as const;
type Shape = (typeof SHAPES)[number];
const CARDS = ["short", "line", "row"] as const;

/* What to add before the first row after the pins, by its shape in cards and as a row in a
   list. With the room a row has of its own, the pins are as far from it as from the name or
   the buttons above them. */
const PINS_GAP_PX = { date: 8, row: 12, line: 12, short: 12, pin: 0, list: Platform.isMobile ? 12 : 9 };

interface Drawn {
	el: HTMLElement;
	selfEl: HTMLElement;
	row: Row;
	look: string;
	open: boolean | null;
}

export class SpaceList extends Component {
	readonly scrollEl: HTMLElement;
	private sizerEl: HTMLElement;
	private emptyEl: HTMLElement;
	/* Out of sight, one of every shape a row can have, to read its height from. */
	private probes = new Map<Shape, HTMLElement>();
	private heights = new Map<Shape, number>();
	/* What a line of words on a card has: its width and its font. */
	private lineEl: HTMLElement;
	private lineWidth = 0;
	private lineFont = "";
	/* The room before the first row, when that is a row or a card. Pins have none. */
	private before = { row: 0, card: 0 };

	private content: Content | null = null;
	private rows: Row[] = [];
	private tops: number[] = [];
	private shapes: Shape[] = [];
	private pins: string[] = [];
	/* How many rows are the pins and what is in them; they come first. */
	private pinCount = 0;
	/* How far down a drop still pins. */
	private pinsEnd = 0;
	/* The row above which the last dragged note would be pinned. */
	private slot = 0;
	private drawn = new Map<string, Drawn>();
	private toggled: Set<string>;
	/* In the "folders" layout: the id of the folder or group last opened, and the row
	   that is open beside the list. */
	private chosen: string | null;
	opened: Branch | null = null;
	/* How the rows are drawn now, and what the cards among them say. */
	private drawnAs: Layout = "tree";
	private previews: Previews | null = null;
	private focused: string | null = null;
	private renaming: string | null = null;
	private renameNext: TAbstractFile | null = null;

	/* `storageKey` remembers which folders are open, on this device. */
	constructor(
		private app: App,
		parentEl: HTMLElement,
		private storageKey?: string,
		private space?: SpaceHooks,
		private layout: Layout = "tree",
	) {
		super();
		const saved: unknown = storageKey ? app.loadLocalStorage(storageKey) : null;
		this.toggled = new Set(Array.isArray(saved) ? (saved as string[]) : []);
		this.chosen = storageKey ? (app.loadLocalStorage(openedKey(storageKey)) as string | null) : null;

		this.scrollEl = parentEl.createDiv({ cls: "nav-files-container sidebar-spaces-list", attr: { tabindex: "0", role: "tree" } });
		this.emptyEl = this.scrollEl.createDiv({ cls: "sidebar-spaces-empty" });
		this.emptyEl.hide();
		this.sizerEl = this.scrollEl.createDiv({ cls: "sidebar-spaces-sizer" });
		for (const shape of SHAPES) {
			const probeEl = this.sizerEl.createDiv({ cls: `tree-item nav-file sidebar-spaces-row sidebar-spaces-probe is-${shape}`, attr: { "aria-hidden": "true" } });
			probeEl.createDiv("tree-item-self nav-file-title").createDiv({ cls: "tree-item-inner", text: "x" });
			this.probes.set(shape, probeEl);
		}
		this.lineEl = this.probes.get("line")!.firstElementChild!.createDiv("sidebar-spaces-preview");
		this.scrollEl.addClass(`mod-${this.drawnAs}`);
	}

	onload(): void {
		const { app, scrollEl, sizerEl } = this;
		this.registerEvent(app.workspace.on("file-open", () => this.draw()));
		this.registerEvent(app.workspace.on("css-change", () => this.measure()));
		this.registerEvent(app.vault.on("rename", (file, old) => this.onRename(file, old)));
		const resizer = new ResizeObserver(() => this.measure());
		resizer.observe(scrollEl);
		for (const probeEl of this.probes.values()) resizer.observe(probeEl);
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

	setLayout(layout: Layout): void {
		if (layout === this.layout) return;
		this.layout = layout;
		if (this.content) this.rebuild();
	}

	/* Rows drawn another way have nothing in common, so all start anew. */
	private drawAs(layout: Layout): void {
		if (layout === this.drawnAs) return;
		this.scrollEl.removeClass(`mod-${this.drawnAs}`);
		this.scrollEl.addClass(`mod-${layout}`);
		this.drawnAs = layout;
		this.clear();
		this.heights.clear();
		if (this.previews) this.removeChild(this.previews);
		const onRead = () => {
			this.place();
			this.draw();
		};
		this.previews = layout === "cards" ? this.addChild(new Previews(this.app, onRead, () => this.rebuild())) : null;
	}

	/* For something else to be shown, from the top and at once. */
	clear(): void {
		for (const { el } of this.drawn.values()) el.remove();
		this.drawn.clear();
		this.rows = [];
		this.renaming = null;
		this.scrollEl.scrollTop = 0;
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
		const folds = this.rows.filter((row) => row.kind !== "file" && row.open !== null);
		return folds.length ? folds.some((row) => row.kind !== "file" && row.open) : null;
	}

	toggleAll(): void {
		if (!this.content) return;
		this.toggled = toggledFor(this.content, !this.isOpen);
		this.save();
		this.rebuild();
	}

	/* --- rows ------------------------------------------------------------- */

	private rebuild(): void {
		const pins = this.pins.flatMap((path) => this.app.vault.getAbstractFileByPath(path) ?? []);
		const listed = (file: TFile) => isListed(this.app, file);
		const { content, layout } = this;
		const build = (toggled: Pick<Set<string>, "has">) => (content ? buildRows(content, toggled, listed, pins, layout) : []);
		const rows = layout === "cards" ? [] : build(this.toggled);
		this.drawAs(layout === "folders" && rows.every((row) => row.kind === "file") ? "cards" : layout);
		const before = new Map(this.rows.map((row, i) => [row.id, this.tops[i]]));
		const first = this.rows.length === 0;
		this.rows = content && this.drawnAs === "cards" ? buildCards(content, listed, pins) : rows;
		this.opened = this.drawnAs === "folders" ? openedRow(rows, this.chosen, () => build({ has: () => true })) : null;
		this.pinCount = this.rows.filter((row) => row.pinned).length;
		/* With nothing to unfold, no row need leave room for an arrow. */
		this.scrollEl.toggleClass("is-flat", this.rows.every((row) => row.kind === "file" || row.open === null));
		this.space?.onRows?.();
		if (!this.rowHeight) this.readSizes();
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
		const { pinCount, rows } = this;
		this.shapes = rows.map((row) => this.shapeOf(row));
		const gap = pinCount && pinCount < rows.length ? PINS_GAP_PX[this.previews ? this.shapes[pinCount] : "list"] : 0;
		const start = pinCount ? 0 : this.previews ? this.before.card : this.before.row;
		let bottom = start;
		this.tops = this.shapes.map((shape, i) => {
			const top = bottom + (i === pinCount ? gap : 0);
			bottom = top + (this.heights.get(shape) ?? 0);
			return top;
		});
		/* With no pins yet, the top of the list is the place for them. */
		this.pinsEnd = pinCount ? this.bottomOf(pinCount - 1) + PINS_REACH_PX : start + (this.heights.get("date") ?? 0) / 2;
		this.sizerEl.style.height = `${bottom}px`;
	}

	private bottomOf(i: number): number {
		return this.tops[i] + (this.heights.get(this.shapes[i]) ?? 0);
	}

	private shapeOf(row: Row): Shape {
		if (!this.previews) return "row";
		if (row.kind !== "file") return "date";
		if (row.pinned) return "pin";
		return CARDS[this.previews.linesOf(row.item.file, (words) => widthOf(words, this.lineFont) <= this.lineWidth)];
	}

	private get rowHeight(): number {
		return this.heights.get("row") ?? 0;
	}

	/* These belong to the theme, the note style and the width, so they are read.
	   Says whether one changed; a list that is not laid out has none. */
	private readSizes(): boolean {
		const { lineEl, scrollEl } = this;
		const { fontStyle, fontWeight, fontSize, fontFamily } = lineEl.win.getComputedStyle(lineEl);
		const font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
		const width = lineEl.clientWidth;
		let changed = !!this.previews && !!width && (width !== this.lineWidth || font !== this.lineFont);
		if (changed) [this.lineWidth, this.lineFont] = [width, font];
		const style = scrollEl.win.getComputedStyle(scrollEl);
		for (const kind of ["row", "card"] as const) {
			const room = parseFloat(style.getPropertyValue(`--sidebar-spaces-before-${kind}`)) || 0;
			changed ||= room !== this.before[kind];
			this.before[kind] = room;
		}
		for (const [shape, probeEl] of this.probes) {
			const { height } = probeEl.getBoundingClientRect();
			if (!height || height === this.heights.get(shape)) continue;
			this.heights.set(shape, height);
			changed = true;
		}
		return changed;
	}

	private measure(): void {
		if (this.readSizes()) this.place();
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
			this.update(item, i, active);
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
		return { el, selfEl, row, look: "", open: null };
	}

	private update(item: Drawn, at: number, active: TFile | null): void {
		const row = this.rows[at];
		item.row = row;
		if (row.id === this.renaming) return;
		const { el, selfEl } = item;
		el.toggleClass("is-past-slot", at >= this.slot);
		const isActive = (other?: Row) => other?.kind === "file" && other.item.file === active;
		selfEl.toggleClass("is-active", isActive(row));
		selfEl.toggleClass("is-opened", row.id === this.opened?.id);
		/* The line between two cards, but not along the one that is lit. */
		const isCard = (shape?: Shape) => !!this.previews && CARDS.some((card) => card === shape);
		const card = isCard(this.shapes[at]);
		el.toggleClass("has-line", card && isCard(this.shapes[at - 1]) && !isActive(row) && !isActive(this.rows[at - 1]));
		for (const shape of SHAPES) el.toggleClass(`is-${shape}`, shape === this.shapes[at]);
		selfEl.toggleClass("has-focus", row.id === this.focused);

		const title = titleOf(row);
		const preview = row.kind === "file" && card && this.shapes[at] !== "short" ? this.previews?.of(row.item.file) : undefined;
		const sort = this.content?.kind === "base" ? undefined : this.content?.sort;
		const detail = row.kind !== "file" ? "" : card ? metaOf(row.item, sort) : row.item.detail;
		const isPin = !!row.pinned && !row.depth;
		const open = row.kind === "file" ? null : row.open;
		const canFold = open !== null;
		const look = JSON.stringify([card, isPin, title, detail, preview, row.depth, canFold]);
		const redraw = look !== item.look;
		if (!redraw && open === item.open) return;
		item.look = look;
		item.open = open;

		el.style.setProperty("--depth", String(row.depth));
		el.setAttr("aria-level", row.depth + 1);
		if (canFold) {
			el.setAttr("aria-expanded", open);
			el.toggleClass("is-collapsed", !open);
			selfEl.querySelector(".collapse-icon")?.toggleClass("is-collapsed", !open);
		}
		/* An open or shut folder keeps its elements, so its arrow can turn. */
		if (!redraw) return;
		selfEl.empty();
		const file = fileOf(row);
		if (file) {
			selfEl.dataset.path = file.path;
			selfEl.draggable = !!dragManager(this.app);
		}
		selfEl.toggleClass("mod-collapsible", canFold);
		if (canFold) {
			const arrowEl = selfEl.createDiv("tree-item-icon collapse-icon");
			setIcon(arrowEl, "right-triangle");
			arrowEl.toggleClass("is-collapsed", !open);
		}
		/* A group is dressed as a folder; only its colour is its own. */
		const kind = row.kind === "file" ? "nav-file" : "nav-folder";
		el.addClass(kind);
		selfEl.addClass(`${kind}-title`);
		el.toggleClass("sidebar-spaces-heading", row.kind === "heading");
		if (isPin) setIcon(selfEl.createDiv("sidebar-spaces-mark"), "lucide-pin");
		/* Without a tree, not every folder has an arrow to be known by, and no group has. */
		if (row.kind !== "file" && this.drawnAs === "folders") setIcon(selfEl.createDiv("sidebar-spaces-mark"), row.kind === "folder" ? "lucide-folder" : "lucide-layers-2");
		selfEl.createDiv({
			cls: `tree-item-inner ${kind}-title-content`,
			text: title,
		});
		if (card) {
			if (preview !== undefined) selfEl.createDiv({ cls: "sidebar-spaces-preview", text: preview });
			selfEl.createDiv({ cls: "sidebar-spaces-meta", text: detail });
			return;
		}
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
		const { app, storageKey } = this;
		if (!storageKey) return;
		app.saveLocalStorage(storageKey, this.toggled.size ? [...this.toggled] : null);
		app.saveLocalStorage(openedKey(storageKey), this.chosen);
	}

	/* An open folder stays open under its new name. */
	private onRename(file: TAbstractFile, old: string): void {
		if (!(file instanceof TFolder)) return;
		const isMoved = (id: string) => id === folderId(old) || id.startsWith(folderId(old) + "/");
		const renamed = (id: string) => folderId(file.path) + id.slice(folderId(old).length);
		const moved = [...this.toggled].filter(isMoved);
		for (const id of moved) {
			this.toggled.delete(id);
			this.toggled.add(renamed(id));
		}
		const isChosen = !!this.chosen && isMoved(this.chosen);
		if (this.chosen && isChosen) this.chosen = renamed(this.chosen);
		if (moved.length || isChosen) this.save();
		/* The new pins may come only after this, and until then it would be unpinned. */
		this.pins = this.pins.map((pin) => (pin === old ? file.path : pin));
		this.rebuild();
	}

	/* --- opening ---------------------------------------------------------- */

	private onClick(evt: MouseEvent): void {
		const hit = this.hit(evt);
		if (!hit || hit.row.id === this.renaming || evt.defaultPrevented) return;
		evt.preventDefault();
		/* The ring is the keyboard's. */
		this.focus(null);
		this.activate(hit.row, evt);
	}

	private activate(row: Row, evt: MouseEvent | KeyboardEvent): void {
		if (row.kind === "file") return void this.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(row.item.file);
		const byKey = !("button" in evt);
		if (!byKey && evt.button !== 0) return;
		/* Beside the list it opens by its row; only the arrow unfolds it. */
		const onArrow = !byKey && !!(evt.target as HTMLElement).closest(".collapse-icon");
		if (this.layout === "tree" || onArrow) return this.toggle(row.id);
		this.chosen = row.id;
		this.opened = row;
		this.save();
		this.draw();
		this.space?.onOpen?.(byKey);
	}

	/* For the keyboard, as it goes from the list to the cards and back. */
	takeFocus(id = this.rows.find((row) => row.kind === "file")?.id): void {
		this.scrollEl.focus({ preventScroll: true });
		if (!id) return;
		this.reveal(id);
		this.focus(id);
	}

	private onKey(evt: KeyboardEvent): void {
		/* The dates among the cards are passed over. */
		const rows = this.drawnAs === "cards" ? this.rows.filter((row) => row.kind === "file") : this.rows;
		if (this.renaming || evt.isComposing || !rows.length) return;
		const at = rows.findIndex((row) => row.id === this.focused);
		const row = rows[at];
		const go = (i: number) => {
			const next = rows[Math.min(Math.max(i, 0), rows.length - 1)];
			this.reveal(next.id);
			this.focus(next.id);
		};
		if (evt.key === "ArrowDown") go(at + 1);
		else if (evt.key === "ArrowUp") go(at < 0 ? rows.length - 1 : at - 1);
		else if (evt.key === "Home") go(0);
		else if (evt.key === "End") go(rows.length - 1);
		else if (!row) return;
		else if (evt.key === "Enter") this.activate(row, evt);
		else if (evt.key === "F2" && row.kind !== "heading") this.startRename(row.id);
		else if (evt.key === "ArrowRight") {
			if (row.kind !== "file" && row.open === false) this.toggle(row.id);
			else if (row.kind !== "file" && this.layout === "folders") this.activate(row, evt);
			else go(at + 1);
		} else if (evt.key === "ArrowLeft") {
			if (this.layout === "cards") this.space?.onLeave?.(true);
			else if (row.kind !== "file" && row.open) this.toggle(row.id);
			else {
				let parent = at - 1;
				while (parent > 0 && (rows[parent].kind === "file" || rows[parent].depth >= row.depth)) parent--;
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
		const bottom = this.bottomOf(i) + sizerEl.offsetTop;
		/* Clear of the switcher, which floats over the foot of the list. */
		const height = scrollEl.clientHeight - (parseFloat(scrollEl.win.getComputedStyle(scrollEl).scrollPaddingBottom) || 0);
		if (top < scrollEl.scrollTop) scrollEl.scrollTop = top;
		else if (bottom > scrollEl.scrollTop + height) scrollEl.scrollTop = bottom - height;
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
			/* Beside the list are notes only, so a new folder would not be seen there. */
			if (this.layout !== "cards") {
				menu.addItem((item) =>
					item
						.setSection("action-primary")
						.setTitle("New folder")
						.setIcon("lucide-folder-plus")
						.onClick(() => void this.createFolder(file)),
				);
			}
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
			/* A card let go among the cards stays where it is, also out of a subfolder. */
			if (this.layout === "cards" && source.source === this) return;
			const isOver = this.scrollEl.contains(evt.target as Node);
			const y = this.yOf(evt);
			/* Among the cards, a drop goes into the folder they are of. */
			const hit = this.layout !== "cards" && isOver ? this.drawn.get(this.rows[this.indexAt(y)]?.id) : null;
			const own = this.space?.savePins && source.file && contains(this.content, source.file) ? source.file.path : null;
			/* Brought in from elsewhere, a pinned file is a file like any other. */
			const isPin = own !== null && source.source === this && this.pins.includes(own);
			const slot = own === null ? null : this.pinSlot(y, isPin);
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
			if (slot === null && !isOver) return;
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

	/* How far down the list the pointer is, and the row there: by where the rows belong, and
	   not where they are drawn, as they make way for the line. */
	private yOf(evt: DragEvent): number {
		const { scrollEl, sizerEl } = this;
		return evt.clientY - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop - sizerEl.offsetTop;
	}

	private indexAt(y: number): number {
		return this.tops.findIndex((top, i) => y >= top && y < this.bottomOf(i));
	}

	/* The row above which a drop here would pin: the nearest pin, or the first row
	   after them. Null where it would not. */
	private pinSlot(y: number, isPin: boolean): number | null {
		const { rows, tops, pinCount } = this;
		if (y >= this.pinsEnd) return null;
		/* A pin only changes place. Anything else can also go into a folder, by the
		   middle of it or the rows in it, which follow an open one at once. */
		const at = this.indexAt(y);
		const over = rows[at] as Row | undefined;
		const part = (y - tops[at]) / (this.bottomOf(at) - tops[at]);
		const isInside = !!over && (over.depth > 0 || (over.kind === "folder" && part > 0.25 && (part < 0.75 || !!over.open)));
		if (isInside && !isPin) return null;
		let slot = pinCount;
		let near = pinCount ? Math.abs(this.bottomOf(pinCount - 1) - y) : 0;
		for (let i = 0; i < pinCount; i++) {
			const off = Math.abs(tops[i] - y);
			if (rows[i].depth || off >= near) continue;
			slot = i;
			near = off;
		}
		return slot;
	}

	/* With no slot, it is unpinned. */
	private dropPin(path: string, slot: number | null, hovering: boolean): DropResult {
		const pins = this.pins.filter((pin) => pin !== path);
		const isNew = pins.length === this.pins.length;
		if (slot === null) {
			if (!hovering) this.space?.savePins?.(pins);
			return { action: "Unpin", dropEffect: "move" };
		}
		const from = (i: number) => this.rows.slice(i, this.pinCount).filter((row) => !row.depth).map((row) => fileOf(row)?.path);
		const next = from(slot).find((other) => other !== path);
		/* Right above or below itself it would not move, so there is nothing to show. */
		const shown = from(0);
		if (!isNew && next === shown[shown.indexOf(path) + 1]) return { dropEffect: "move" };
		if (!hovering) {
			pins.splice(next ? pins.indexOf(next) : pins.length, 0, path);
			this.space?.savePins?.(pins);
		}
		this.openSlot(slot);
		return { action: isNew ? "Pin" : "Move here", dropEffect: "move", hoverEl: this.sizerEl, hoverClass: "is-pinning" };
	}

	/* Places the line, and marks the rows that make way for it. They do so for as long as
	   Obsidian keeps the class of the drop on the list. */
	private openSlot(slot: number): void {
		const isBetween = slot > 0 && slot < this.pinCount;
		this.sizerEl.setCssProps({
			"--sidebar-spaces-slot": `${slot ? Math.round(this.bottomOf(slot - 1)) + 3 : (this.tops[0] ?? 0) - 1}px`,
			/* Between two pins is no room yet, so they part further. */
			"--sidebar-spaces-step": isBetween ? "10px" : "6px",
		});
		if (slot === this.slot) return;
		this.slot = slot;
		this.draw();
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
