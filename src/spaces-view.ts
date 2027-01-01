/* The sidebar pane: spaces side by side, and a switcher at its foot.

   The swipe is the browser's own. The spaces sit in a horizontal scroller with
   CSS scroll snapping, so it follows the fingers, carries the momentum and
   lands without any code running. The plugin only reads where it landed. */
import { Component, ItemView, Keymap, Menu, setIcon, setTooltip, TFolder } from "obsidian";
import type { TAbstractFile, WorkspaceLeaf } from "obsidian";
import { openSort, SpaceQuery } from "./base-view.ts";
import { renewGlass } from "./internals.ts";
import type SidebarSpacesPlugin from "./main.ts";
import type { Space } from "./main.ts";
import { PathWatch } from "./path-watch.ts";
import { SpaceList } from "./space-list.ts";
import { blend, lookOf, wearStyle } from "./style.ts";
import type { Look } from "./style.ts";
import { SORT_NAMES } from "./tree.ts";
import type { SortBy } from "./tree.ts";

export const VIEW_TYPE = "sidebar-spaces";
const CURRENT_KEY = "sidebar-spaces-current";
export const foldsKey = (space: Space) => `sidebar-spaces-folds-${space.id}`;
const SWIPE_SLOP_PX = 10;
const DRAG_SLOP_PX = 5;
/* How long the window takes between a style and the theme's own look. */
const FADE_MS = 300;

/* What folding all would do now, as the File Explorer has it. */
function foldAction({ isOpen }: SpaceList): { title: string; icon: string } | null {
	if (isOpen === null) return null;
	return isOpen ? { title: "Collapse all", icon: "lucide-chevrons-down-up" } : { title: "Expand all", icon: "lucide-chevrons-up-down" };
}

/* A space's pane, and its icon in the switcher. */
class Pane extends Component {
	readonly el: HTMLElement;
	readonly tab: HTMLElement = createDiv({ cls: "sidebar-spaces-tab clickable-icon", attr: { role: "tab" } });
	readonly list: SpaceList;
	private titleEl: HTMLElement;
	/* Beside the name. The first two are for a folder, the third for handpicked notes. */
	private actions: HTMLElement[] = [];
	private noteEl: HTMLElement;
	private folderEl: HTMLElement;
	private addEl: HTMLElement;
	private sortEl: HTMLElement;
	private foldEl: HTMLElement;
	private editEl: HTMLElement;
	/* Bases waits for its element to be laid out, so this is transparent
	   rather than hidden. */
	private queryEl: HTMLElement;
	private source: PathWatch | SpaceQuery | null = null;
	private shown = "";

	constructor(
		private view: SpacesView,
		public space: Space,
	) {
		super();
		this.el = createDiv("sidebar-spaces-pane");
		const headEl = this.el.createDiv("sidebar-spaces-head");
		this.titleEl = headEl.createDiv({ cls: "sidebar-spaces-title", attr: { role: "button" } });
		const button = (label = "", icon = "") => {
			const el = headEl.createEl("button", { cls: "sidebar-spaces-action clickable-icon", attr: { "aria-label": label } });
			setIcon(el, icon);
			this.actions.push(el);
			return el;
		};
		/* As in the File Explorer, and in its order. */
		this.noteEl = button("New note", "lucide-edit");
		this.folderEl = button("New folder", "lucide-folder-plus");
		this.addEl = button("Add note or folder", "lucide-plus");
		this.sortEl = button("Sort by", "lucide-sort-asc");
		this.foldEl = button();
		this.foldEl.addClass("mod-fold");
		this.editEl = button("Edit space", "lucide-sliders-horizontal");
		this.list = this.addChild(new SpaceList(view.app, this.el, foldsKey(space), {
			addMenuItems: (menu, file) => view.addFileItems(menu, this.space, file),
			savePins: (pins) => void view.plugin.updateSpace(this.space, { pins }),
			onRows: () => this.showFold(),
		}));
		this.showFold();
		this.queryEl = this.el.createDiv({ cls: "sidebar-spaces-query", attr: { "aria-hidden": "true" } });
	}

	onload(): void {
		const menu = (evt: MouseEvent) => {
			evt.preventDefault();
			this.view.showSpaceMenu(evt, this.space);
		};
		this.registerDomEvent(this.titleEl, "click", menu);
		this.registerDomEvent(this.titleEl, "contextmenu", menu);
		this.registerDomEvent(this.titleEl, "keydown", (evt) => {
			if (evt.key !== "Enter" && evt.key !== " ") return;
			evt.preventDefault();
			this.view.showSpaceMenu(this.titleEl, this.space);
		});
		const inFolder = (make: (folder: TFolder, evt: MouseEvent) => Promise<void>) => (evt: MouseEvent) => {
			const folder = this.view.app.vault.getAbstractFileByPath(this.space.path);
			if (folder instanceof TFolder) void make(folder, evt);
		};
		this.registerDomEvent(this.noteEl, "click", inFolder((folder, evt) => this.list.createNote(folder, Keymap.isModEvent(evt))));
		this.registerDomEvent(this.folderEl, "click", inFolder((folder) => this.list.createFolder(folder)));
		this.registerDomEvent(this.addEl, "click", () => this.view.plugin.promptAddPick(this.space));
		this.registerDomEvent(this.sortEl, "click", () => void this.sort());
		this.registerDomEvent(this.foldEl, "click", () => this.list.toggleAll());
		this.registerDomEvent(this.editEl, "click", () => this.view.plugin.editSpace(this.space));
		this.registerDomEvent(this.tab, "click", () => this.view.goTo(this.space.id));
		this.registerDomEvent(this.tab, "contextmenu", (evt) => this.view.showSpaceMenu(evt, this.space));
		this.registerDomEvent(this.tab, "pointerdown", (evt) => this.view.dragTab(evt, this.space));
		this.register(() => {
			this.el.remove();
			this.tab.remove();
		});
	}

	update(space: Space): void {
		this.space = space;
		this.titleEl.setText(space.name);
		for (const el of [this.noteEl, this.folderEl]) el.toggle(space.kind === "folder");
		this.addEl.toggle(space.kind === "handpick");
		this.list.setPins(space.pins ?? []);
		setIcon(this.tab, space.icon);
		setTooltip(this.tab, space.name, { placement: "top" });
		const shown = JSON.stringify([space.kind, space.path, space.view, space.kind === "base" && !space.path && space.base, space.kind === "handpick" && space.picks, space.kind !== "base" && space.sort]);
		if (shown !== this.shown) {
			this.shown = shown;
			this.reload();
		}
	}

	/* The Tab key stops only in the space in sight, not in those beside it. */
	setCurrent(current: boolean): void {
		this.tab.toggleClass("is-active", current);
		this.tab.setAttr("aria-selected", current);
		for (const el of [this.tab, this.titleEl, ...this.actions, this.list.scrollEl]) el.tabIndex = current ? 0 : -1;
	}

	/* A base sorts itself, by any property, and has its own popup for that. Where that
	   cannot be opened, its toolbar in the dialog still can. */
	private async sort(): Promise<void> {
		const { space, sortEl, view } = this;
		if (space.kind !== "base") return view.showSortMenu(sortEl, space);
		const opened = await openSort(view.app, space, sortEl, this, (base) => void view.plugin.updateSpace(space, { base }));
		if (!opened) view.plugin.editSpace(space);
	}

	/* The File Explorer's button, here only when there is something to fold. */
	private showFold(): void {
		const fold = foldAction(this.list);
		this.foldEl.toggle(!!fold);
		if (!fold) return;
		this.foldEl.setAttr("aria-label", fold.title);
		setIcon(this.foldEl, fold.icon);
	}

	isBase(path: string): boolean {
		return this.space.kind === "base" && !!path && this.space.path === path;
	}

	/* The list stays as it is until the new source answers. */
	reload(): void {
		if (this.source) this.removeChild(this.source);
		const { app } = this.view;
		const { kind, path, view, picks = [], sort } = this.space;
		const edits = sort === "byModifiedTime" || sort === "byModifiedTimeReverse";
		const problem = (message: string) => this.list.setProblem(message);
		const start = () => {
			if (kind === "base") return new SpaceQuery(app, this.queryEl, this.space, view, (groups) => this.list.setContent({ kind, groups }), problem);
			if (kind === "handpick") return new PathWatch(app, picks, edits, (files) => this.list.setContent({ kind, files, sort }));
			return new PathWatch(app, [path], edits, ([folder]) => {
				if (folder instanceof TFolder) this.list.setContent({ kind, folder, sort });
				else problem(`The folder ${path} is missing.`);
			});
		};
		this.source = this.addChild<PathWatch | SpaceQuery>(start());
	}
}

export class SpacesView extends ItemView {
	navigation = false;
	icon = "lucide-gallery-horizontal-end";
	private scroller!: HTMLElement;
	private track!: HTMLElement;
	private switcher!: HTMLElement;
	private welcome!: HTMLElement;
	private panes = new Map<string, Pane>();
	private current: string | null;
	/* On the way to a space that was picked, not swiped to: where from, and in what look. */
	private glide: { at: number; look: Look } | null = null;
	private worn = lookOf();
	/* Whether the window wears a style at all, and, as that changes, from what look it
	   fades and since when. */
	private isOn = false;
	private fade: { look: Look; since: number } | null = null;
	private frame = 0;
	/* What is being picked in a dialog, and worn meanwhile. */
	private picked: Pick<Space, "style"> | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		readonly plugin: SidebarSpacesPlugin,
	) {
		super(leaf);
		this.current = this.app.loadLocalStorage(CURRENT_KEY) as string | null;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Spaces";
	}

	async onOpen(): Promise<void> {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("sidebar-spaces");
		this.scroller = contentEl.createDiv("sidebar-spaces-scroller");
		this.track = this.scroller.createDiv("sidebar-spaces-track");
		this.welcome = contentEl.createDiv("sidebar-spaces-welcome");
		this.welcome.createDiv({ text: "A space shows a folder, the notes a base finds, or the ones you pick. Swipe sideways to move between spaces." });
		this.welcome
			.createEl("button", { text: "Create a space", cls: "mod-cta" })
			.addEventListener("click", () => this.plugin.promptNewSpace());
		/* Obsidian's class for its floating glass; it does nothing on a desktop. */
		this.switcher = contentEl.createDiv("sidebar-spaces-bar mod-raised").createDiv({ cls: "sidebar-spaces-switcher", attr: { role: "tablist" } });

		this.registerDomEvent(this.switcher, "keydown", (evt) => this.onSwitcherKey(evt));
		this.registerDomEvent(this.scroller, "scroll", () => this.follow(), { passive: true });
		this.registerDomEvent(this.scroller, "scrollend", () => {
			/* A closed sidebar has no width, and so no place to read. */
			if (!this.scroller.clientWidth) return;
			this.remember(this.indexAt());
			this.glide = null;
			this.follow();
		});
		/* A new width moves every space, but the scroller keeps its offset in
		   pixels. This runs after layout and before paint, so nothing jumps. */
		const resizer = new ResizeObserver(() => this.hold());
		resizer.observe(this.scroller);
		this.register(() => resizer.disconnect());
		this.register(() => {
			window.cancelAnimationFrame(this.frame);
			wearStyle(this.app);
		});
		/* Comes with every change of tab, in a closed sidebar too. */
		this.registerEvent(this.app.workspace.on("resize", () => {
			if (this.isOn !== this.shouldBeOn()) this.dress(this.index(), this.index());
		}));
		this.registerEvent(this.app.workspace.on("css-change", () => renewGlass(this.app)));
		this.guardDrawer();

		const reloadIfBase = (file: { path: string }) => {
			for (const pane of this.panes.values()) if (pane.isBase(file.path)) pane.reload();
		};
		this.registerEvent(this.app.vault.on("modify", reloadIfBase));
		this.registerEvent(this.app.vault.on("create", reloadIfBase));
		this.registerEvent(this.app.vault.on("delete", reloadIfBase));
		this.sync();
	}

	/* Makes the pane match the settings. Spaces that stay keep their list. */
	sync(): void {
		if (!this.track) return;
		const { spaces, noteStyle, showName, showActions, actionPosition } = this.plugin.settings;
		this.contentEl.toggleClass("is-spacious", noteStyle === "spacious");
		this.contentEl.toggleClass("has-no-names", !showName);
		this.contentEl.toggleClass("has-no-actions", !showActions || !this.plugin.canShowActions());
		this.contentEl.toggleClass("has-actions-below", actionPosition === "below");
		this.contentEl.toggleClass("has-no-spaces", spaces.length === 0);
		this.contentEl.style.setProperty("--spaces", String(Math.max(1, spaces.length)));

		for (const [id, pane] of this.panes) {
			if (spaces.some((space) => space.id === id)) continue;
			this.panes.delete(id);
			this.removeChild(pane);
		}
		this.track.querySelectorAll(":scope > .sidebar-spaces-stop").forEach((el) => el.remove());
		spaces.forEach((space, i) => {
			let pane = this.panes.get(space.id);
			if (!pane) {
				this.panes.set(space.id, (pane = this.addChild(new Pane(this, space))));
				this.track.append(pane.el);
				this.switcher.append(pane.tab);
				pane.setCurrent(false);
			}
			/* An element moved in the page loses its scroll and starts its look anew;
			   one given an order does not. */
			pane.el.style.order = pane.tab.style.order = String(i);
			pane.update(space);
		});
		/* The snap points are still markers, not the panes, so the panes can be
		   drawn off their place without moving where a swipe lands. */
		spaces.forEach((_, i) => {
			this.track.createDiv("sidebar-spaces-stop").style.insetInlineStart = `${(i * 100) / spaces.length}%`;
		});
		this.hold();
	}

	step(by: number): void {
		this.goTo(this.plugin.settings.spaces[this.index() + by]?.id);
	}

	/* The scroller glides there, just as a swipe would land. */
	goTo(id: string | undefined): void {
		const i = this.plugin.settings.spaces.findIndex((space) => space.id === id);
		if (i < 0) return;
		/* Where it is going counts at once, so a resize or a new space on the
		   way cannot send it back. */
		this.remember(i);
		if (!this.scroller.clientWidth) return this.light(i, i);
		const at = this.position();
		/* Already there, it would not scroll, and so never arrive. */
		this.glide = at === i ? null : { at, look: this.worn };
		this.scroller.scrollTo({ left: this.offset(i), behavior: this.isStill() ? "instant" : "smooth" });
	}

	/* Nothing moves in a window out of sight, or for who wants it so. */
	private isStill(): boolean {
		const { win } = this.scroller;
		return win.document.hidden || win.matchMedia("(prefers-reduced-motion: reduce)").matches;
	}

	showSpaceMenu(at: MouseEvent | HTMLElement, space: Space): void {
		const menu = new Menu();
		const add = (section: string, title: string, icon: string, run: () => void) =>
			menu.addItem((item) => item.setSection(section).setTitle(title).setIcon(icon).onClick(run));
		add("space", "Edit space", "lucide-sliders-horizontal", () => this.plugin.editSpace(space));
		const source = space.path ? this.app.vault.getAbstractFileByPath(space.path) : null;
		const list = this.panes.get(space.id)?.list;
		if (space.kind === "base" && source) add("space", "Open base", "lucide-layout-list", () => void this.plugin.openBase(space));
		const fold = list && foldAction(list);
		if (fold) add("space", fold.title, fold.icon, () => list.toggleAll());
		if (space.kind === "folder" && source instanceof TFolder && list) {
			add("action", "New note", "lucide-edit", () => void list.createNote(source, false));
			add("action", "New folder", "lucide-folder-plus", () => void list.createFolder(source));
		}
		if (space.kind === "handpick") add("action", "Add note or folder", "lucide-list-plus", () => this.plugin.promptAddPick(space));
		add("new", "New space", "lucide-plus", () => this.plugin.promptNewSpace());
		if ("clientX" in at) return void menu.showAtMouseEvent(at);
		this.showUnder(at, menu);
	}

	showSortMenu(el: HTMLElement, space: Space): void {
		const menu = new Menu();
		for (const [sort, name] of Object.entries(SORT_NAMES) as [SortBy, string][]) {
			menu.addItem((item) =>
				item
					.setTitle(name)
					.setChecked(sort === (space.sort ?? "alphabetical"))
					.onClick(() => void this.plugin.updateSpace(space, { sort })),
			);
			/* In pairs, as in the File Explorer. */
			if (sort.endsWith("Reverse")) menu.addSeparator();
		}
		this.showUnder(el, menu);
	}

	private showUnder(el: HTMLElement, menu: Menu): void {
		const { left, bottom } = el.getBoundingClientRect();
		menu.setParentElement(el).showAtPosition({ x: left, y: bottom }, el.doc);
	}

	addFileItems(menu: Menu, space: Space, file: TAbstractFile): void {
		const { plugin } = this;
		const add = (title: string, icon: string, run: () => void) =>
			menu.addItem((item) => item.setSection("action").setTitle(title).setIcon(icon).onClick(run));
		const { pins = [] } = space;
		/* A new pin goes last, which leaves the order set by hand. */
		if (!pins.includes(file.path)) add("Pin", "lucide-pin", () => void plugin.updateSpace(space, { pins: [...pins, file.path] }));
		else add("Unpin", "lucide-pin-off", () => void plugin.updateSpace(space, { pins: pins.filter((pin) => pin !== file.path) }));
		/* What is inside a picked folder was not itself picked. */
		if (space.kind !== "handpick" || !space.picks?.includes(file.path)) return;
		if (plugin.handpicked().length > 1) add("Move to another space...", "lucide-arrow-right-left", () => plugin.promptMovePick(file, space));
		add(`Remove from ${space.name}`, "lucide-list-x", () => void plugin.removePick(file, space));
	}

	get currentSpace(): Space | undefined {
		return this.plugin.settings.spaces[this.index()];
	}

	private index(): number {
		return Math.max(0, this.plugin.settings.spaces.findIndex((space) => space.id === this.current));
	}

	/* The icons as they are seen; in the page they stay in the order they were made. */
	private tabs = () => this.plugin.settings.spaces.flatMap((space) => this.panes.get(space.id)?.tab ?? []);
	private rtl = () => getComputedStyle(this.scroller).direction === "rtl";
	/* Not clientWidth, which is rounded: each space would be off by a little more. */
	private width = () => Math.max(1, this.scroller.getBoundingClientRect().width);
	private offset = (i: number) => i * this.width() * (this.rtl() ? -1 : 1);
	/* Where the scroller is, counted in spaces: 1.5 is halfway from the second to the third.
	   It stops at whole pixels and a space can start between two, so near enough is there. */
	private position = () => {
		const at = Math.abs(this.scroller.scrollLeft) / this.width();
		const nearest = Math.round(at);
		return Math.abs(at - nearest) * this.width() < 1 ? nearest : at;
	};
	private indexAt = () => Math.round(this.position());

	private hold(): void {
		this.glide = null;
		if (this.scroller.clientWidth) this.scroller.scrollLeft = this.offset(this.index());
		this.light(this.index(), this.index());
	}

	/* A swipe lights each space as it comes. A picked one is lit from the start,
	   and those passed on the way are not. */
	private follow(): void {
		this.light(this.glide ? this.index() : this.indexAt(), this.position());
	}

	private remember(i: number): void {
		const id = this.plugin.settings.spaces[i]?.id;
		if (id && id !== this.current) this.app.saveLocalStorage(CURRENT_KEY, (this.current = id));
	}

	/* The phone's capsule moves with the swipe, so it goes by the exact position.
	   So does a switcher with more spaces than fit, to keep the current in sight. */
	private light(active: number, position: number): void {
		const { switcher } = this;
		const tabs = this.tabs();
		if (switcher.scrollWidth > switcher.clientWidth && tabs.length > 1) {
			const step = tabs[1].offsetLeft - tabs[0].offsetLeft;
			switcher.scrollLeft = tabs[0].offsetLeft + position * step - (switcher.clientWidth - tabs[0].offsetWidth) / 2;
		}
		switcher.setCssProps({ "--sidebar-spaces-at": String(position) });
		this.dress(active, position);
		/* A swipe calls this all the way; the rest changes once per space. */
		if (tabs[active]?.tabIndex === 0) return;
		this.plugin.settings.spaces.forEach((space, i) => this.panes.get(space.id)?.setCurrent(i === active));
	}

	/* The window wears the style of the space in sight, and between two a blend of both.
	   To a picked one it goes straight, and not by the colors of those passed. The text
	   goes with the lit space. Turning to glass takes a moment, so the window stays glass
	   for as long as any space needs it. With another tab in place of this one, it fades
	   to the theme's own look, and back with this one. */
	private dress(active: number, position: number): void {
		window.cancelAnimationFrame(this.frame);
		const { glide, picked } = this;
		const { spaces } = this.plugin.settings;
		const isOn = this.shouldBeOn();
		if (isOn !== this.isOn) this.fade = this.isStill() ? null : { look: this.worn, since: performance.now() };
		this.isOn = isOn;
		const look = (i: number) => lookOf(isOn ? (picked ?? spaces[i])?.style : undefined);
		const i = Math.floor(position);
		const there = glide ? blend(glide.look, look(active), (position - glide.at) / (active - glide.at)) : blend(look(i), look(i + 1), position - i);
		const t = this.fade ? (performance.now() - this.fade.since) / FADE_MS : 1;
		if (t >= 1) this.fade = null;
		/* It starts gently, as changing tabs makes the first frame a long one. */
		this.worn = this.fade ? blend(this.fade.look, there, t * t * (3 - 2 * t)) : there;
		wearStyle(this.app, this.worn, look(active), [picked, ...spaces].some((space) => space?.style?.translucency));
		if (this.fade) this.frame = window.requestAnimationFrame(() => this.dress(active, position));
	}

	/* While this is the tab chosen in its sidebar, even a closed one, or a style is being
	   picked. A tab not chosen is hidden, and on mobile taken off the page. */
	private shouldBeOn(): boolean {
		const leafEl = this.containerEl.parentElement;
		return !!this.picked || (!!leafEl?.parentElement && leafEl.style.display !== "none");
	}

	preview(picked: Pick<Space, "style"> | null): void {
		this.picked = picked;
		this.dress(this.index(), this.index());
	}

	/* As tabs work elsewhere: Tab reaches the current one, arrows go on from there. */
	private onSwitcherKey(evt: KeyboardEvent): void {
		const tabs = this.tabs();
		const at = tabs.indexOf(evt.target as HTMLElement);
		if (at < 0) return;
		const onward = this.rtl() ? -1 : 1;
		const to = { ArrowRight: at + onward, ArrowLeft: at - onward, Home: 0, End: tabs.length - 1, Enter: at, " ": at }[evt.key];
		if (to === undefined) return;
		evt.preventDefault();
		if (!tabs[to]) return;
		tabs[to].focus({ preventScroll: true });
		this.goTo(this.plugin.settings.spaces[to].id);
	}

	/* The icon goes with the pointer, and those it passes make room. The order
	   changes once, on letting go; back in its own place, that is only a click.
	   A finger already holds for the menu and swipes to scroll, so it cannot drag. */
	dragTab(press: PointerEvent, space: Space): void {
		const { switcher } = this;
		const tabs = this.tabs();
		if (press.button || press.ctrlKey || press.pointerType === "touch" || tabs.length < 2) return;
		const from = this.plugin.settings.spaces.indexOf(space);
		const tab = tabs[from];
		const step = tabs[1].offsetLeft - tabs[0].offsetLeft;
		const start = press.clientX + switcher.scrollLeft;
		let to = from;
		tab.setPointerCapture(press.pointerId);
		tab.onpointermove = (evt) => {
			if (!tab.hasClass("is-dragged") && Math.abs(evt.clientX - press.clientX) < DRAG_SLOP_PX) return;
			const by = Math.clamp((evt.clientX + switcher.scrollLeft - start) / step, -from, tabs.length - 1 - from);
			to = from + Math.round(by);
			switcher.addClass("is-sorting");
			tab.addClass("is-dragged");
			tabs.forEach((el, i) => {
				const shift = i === from ? by : i > from && i <= to ? -1 : i < from && i >= to ? 1 : 0;
				el.style.transform = `translateX(${shift * step}px)`;
			});
			tab.scrollIntoView({ block: "nearest", inline: "nearest" });
			/* A tooltip in sight is placed again, and so goes along. */
			setTooltip(tab, space.name, { placement: "top" });
		};
		tab.onlostpointercapture = () => {
			const left = (el: HTMLElement) => el.getBoundingClientRect().left;
			const seen = tabs.map(left);
			tab.onpointermove = tab.onlostpointercapture = null;
			switcher.removeClass("is-sorting");
			tab.removeClass("is-dragged");
			for (const el of tabs) el.style.removeProperty("transform");
			if (to !== from) {
				/* Settings that synced in during the drag have other spaces. */
				if (this.plugin.settings.spaces[from] === space) void this.plugin.moveSpace(from, to);
				/* Letting go also clicks, at once; after a move that is not meant. */
				tab.addEventListener("click", (evt) => evt.stopImmediatePropagation(), { capture: true, signal: AbortSignal.timeout(0) });
			}
			/* From where each was seen to where it now belongs. */
			tabs.forEach((el, i) => {
				const by = seen[i] - left(el);
				if (by) el.animate({ transform: [`translateX(${by}px)`, "none"] }, { duration: 150, easing: "ease-out" });
			});
		};
	}

	/* On a phone the pane sits in a drawer that a sideways swipe closes. A swipe
	   the scroller can still take stops here; one past the last space goes on. */
	private guardDrawer(): void {
		let start: { x: number; y: number; mine: boolean | null } | null = null;
		this.registerDomEvent(
			this.scroller,
			"touchstart",
			(evt) => {
				const touch = evt.touches[0];
				start = touch && evt.touches.length === 1 ? { x: touch.clientX, y: touch.clientY, mine: null } : null;
			},
			{ passive: true },
		);
		this.registerDomEvent(
			this.scroller,
			"touchmove",
			(evt) => {
				const touch = evt.touches[0];
				if (!start || !touch) return;
				const dx = start.x - touch.clientX;
				const dy = start.y - touch.clientY;
				if (start.mine === null) {
					if (Math.hypot(dx, dy) < SWIPE_SLOP_PX) return;
					const { scrollLeft, scrollWidth, clientWidth } = this.scroller;
					const at = Math.abs(scrollLeft);
					const onward = this.rtl() ? dx < 0 : dx > 0;
					start.mine = Math.abs(dx) > Math.abs(dy) && (onward ? at < scrollWidth - clientWidth - 1 : at > 1);
				}
				if (start.mine) evt.stopPropagation();
			},
			{ passive: true },
		);
	}
}
