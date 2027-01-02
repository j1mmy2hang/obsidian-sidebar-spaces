/* The sidebar pane: spaces side by side, and a switcher at its foot.

   The swipe is the browser's own. The spaces sit in a horizontal scroller with
   CSS scroll snapping, so it follows the fingers, carries the momentum and
   lands without any code running. The plugin only reads where it landed. */
import { Component, ItemView, Keymap, Menu, setIcon, setTooltip, TFolder } from "obsidian";
import type { TAbstractFile, WorkspaceLeaf } from "obsidian";
import { openSort, SpaceQuery } from "./base-view.ts";
import { CardsPane } from "./cards-pane.ts";
import { renewGlass, sidebarWidth } from "./internals.ts";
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
/* The width of the sidebar from before it made room for the cards, on this device. */
const WIDTH_KEY = "sidebar-spaces-width";
const LIST_PX = 300;
const CARDS_PX = 300;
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
	private cards: CardsPane | null = null;
	private titleEl: HTMLElement;
	/* The buttons that go with the name. Some are only for one kind of space. */
	private actions: { el: HTMLElement; only?: Space["kind"] }[] = [];
	private sortEl: HTMLElement;
	private foldEl: HTMLElement;
	/* Bases waits for its element to be laid out, so this is transparent
	   rather than hidden. */
	private queryEl: HTMLElement;
	private source: PathWatch | SpaceQuery | null = null;
	private shown = "";
	private addMenuItems = (menu: Menu, file: TAbstractFile) => this.view.addFileItems(menu, this.space, file);

	constructor(
		private view: SpacesView,
		public space: Space,
	) {
		super();
		this.el = createDiv("sidebar-spaces-pane");
		const mainEl = this.el.createDiv("sidebar-spaces-main");
		const headEl = mainEl.createDiv("sidebar-spaces-head");
		this.titleEl = headEl.createDiv({ cls: "sidebar-spaces-title", attr: { role: "button" } });
		const button = (label: string, icon: string, run: (evt: MouseEvent) => void, only?: Space["kind"]) => {
			const el = headEl.createEl("button", { cls: "sidebar-spaces-action clickable-icon", attr: { "aria-label": label } });
			setIcon(el, icon);
			el.addEventListener("click", run);
			this.actions.push({ el, only });
			return el;
		};
		const inFolder = (make: (folder: TFolder, evt: MouseEvent) => Promise<void>) => (evt: MouseEvent) => {
			const folder = view.app.vault.getAbstractFileByPath(this.space.path);
			if (folder instanceof TFolder) void make(folder, evt);
		};
		/* As in the File Explorer, and in its order. */
		button("New note", "lucide-edit", inFolder((folder, evt) => this.list.createNote(folder, Keymap.isModEvent(evt))), "folder");
		button("New folder", "lucide-folder-plus", inFolder((folder) => this.list.createFolder(folder)), "folder");
		button("Add note or folder", "lucide-plus", () => view.plugin.promptAddPick(this.space), "handpick");
		this.sortEl = button("Sort by", "lucide-sort-asc", () => void this.sort());
		this.foldEl = button("", "", () => this.list.toggleAll());
		this.foldEl.addClass("mod-fold");
		button("Edit space", "lucide-sliders-horizontal", () => view.plugin.editSpace(this.space));
		this.list = this.addChild(new SpaceList(view.app, mainEl, foldsKey(space), {
			addMenuItems: this.addMenuItems,
			savePins: (pins) => void view.plugin.updateSpace(this.space, { pins }),
			onRows: () => {
				this.showFold();
				this.showCards();
			},
			onOpen: (byKey) => {
				this.showCards();
				this.el.addClass("is-in-cards");
				if (byKey) this.cards?.list.takeFocus();
			},
		}));
		this.showFold();
		this.queryEl = mainEl.createDiv({ cls: "sidebar-spaces-query", attr: { "aria-hidden": "true" } });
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
		for (const { el, only } of this.actions) if (only) el.toggle(only === space.kind);
		this.setBeside(this.view.plugin.showsCards());
		this.list.setPins(space.pins ?? []);
		setIcon(this.tab, space.icon);
		setTooltip(this.tab, space.name, { placement: "top" });
		const shown = JSON.stringify([space.kind, space.path, space.view, space.kind === "base" && !space.path && space.base, space.kind === "handpick" && space.picks, space.kind !== "base" && this.view.plugin.sortOf(space)]);
		if (shown !== this.shown) {
			this.shown = shown;
			this.reload();
		}
	}

	/* The Tab key stops only in the space in sight, not in those beside it. */
	setCurrent(current: boolean): void {
		this.tab.toggleClass("is-active", current);
		this.tab.setAttr("aria-selected", current);
		const cards = this.cards ? [this.cards.backEl, this.cards.list.scrollEl] : [];
		for (const el of [this.tab, this.titleEl, ...this.actions.map(({ el }) => el), this.list.scrollEl, ...cards]) el.tabIndex = current ? 0 : -1;
	}

	private setBeside(beside: boolean): void {
		if (beside === !!this.cards) return;
		if (this.cards) {
			this.removeChild(this.cards);
			this.cards = null;
		} else {
			this.cards = this.addChild(new CardsPane(this.view.app, this.el, {
				addMenuItems: this.addMenuItems,
				onLeave: (byKey) => {
					this.el.removeClass("is-in-cards");
					if (byKey) this.list.takeFocus(this.list.opened?.id);
				},
			}));
			this.setCurrent(this.tab.hasClass("is-active"));
		}
		this.list.setLayout(beside ? "folders" : "tree");
	}

	/* With no folder or group in the space, the list has all the room. */
	private showCards(): void {
		const { opened } = this.list;
		this.el.toggleClass("has-cards", !!opened);
		if (opened) this.cards?.show(opened, this.view.plugin.sortOf(this.space));
		else this.el.removeClass("is-in-cards");
	}

	/* A base sorts itself, by any property, and has its own popup for that. Where that
	   cannot be opened, its toolbar in the dialog still can. */
	private async sort(): Promise<void> {
		const { space, sortEl, view } = this;
		if (space.kind !== "base") return view.showSortMenu(sortEl, view.plugin.sortOf(space), (sort) => void view.plugin.updateSpace(space, { sort }));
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
		const { kind, path, picks = [] } = this.space;
		const sort = this.view.plugin.sortOf(this.space);
		const edits = sort === "byModifiedTime" || sort === "byModifiedTimeReverse";
		const problem = (message: string) => this.list.setProblem(message);
		const start = () => {
			if (kind === "base") return new SpaceQuery(app, this.queryEl, this.space, (groups) => this.list.setContent({ kind, groups }), problem);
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
	/* The width that the spaces were last put in place for. */
	private held = 0;
	private worn = lookOf();
	/* Whether the window wears a style at all, and, as that changes or the space in sight is
	   deleted, from what look it fades and since when. */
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
			this.makeRoom();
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
		const { spaces, showName, actionPosition } = this.plugin.settings;
		this.contentEl.toggleClass("is-beside", this.plugin.showsCards());
		this.makeRoom();
		this.contentEl.toggleClass("has-no-names", !showName);
		this.contentEl.toggleClass("has-no-actions", !this.plugin.showsActions());
		this.contentEl.toggleClass("has-actions-below", actionPosition === "below" && this.plugin.showsActions());
		this.contentEl.toggleClass("has-no-spaces", spaces.length === 0);
		this.contentEl.style.setProperty("--spaces", String(Math.max(1, spaces.length)));

		for (const [id, pane] of this.panes) {
			if (spaces.some((space) => space.id === id)) continue;
			/* The one after the space in sight takes its place, or else the one before. */
			if (id === this.current) {
				this.remember(Math.min(Number(pane.el.style.order), spaces.length - 1));
				this.startFade();
			}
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

	/* Cards need room beside the list, so the sidebar gets wider when their style is chosen,
	   and goes back when it is left. In between, its width is the user's. */
	private makeRoom(): void {
		const { app, leaf } = this;
		const beside = this.plugin.showsCards();
		let before = app.loadLocalStorage(WIDTH_KEY) as number | null;
		const width = sidebarWidth(leaf);
		if (width && beside !== !!before) {
			const most = 0.6 * this.containerEl.win.innerWidth;
			sidebarWidth(leaf, before ?? Math.max(width, Math.min(Math.min(width, LIST_PX) + CARDS_PX, most)));
			before = beside ? width : null;
			app.saveLocalStorage(WIDTH_KEY, before);
		}
		if (before) this.contentEl.style.setProperty("--sidebar-spaces-list-width", `${Math.min(Math.round(before), LIST_PX)}px`);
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
		menu.addItem((item) =>
			item
				.setSection("danger")
				.setTitle("Delete space")
				.setIcon("lucide-trash-2")
				.setWarning(true)
				.onClick(() => this.plugin.confirmRemoveSpace(space)),
		);
		if ("clientX" in at) return void menu.showAtMouseEvent(at);
		this.showUnder(at, menu);
	}

	showSortMenu(el: HTMLElement, current: SortBy, save: (sort: SortBy) => void): void {
		const menu = new Menu();
		for (const [sort, name] of Object.entries(SORT_NAMES) as [SortBy, string][]) {
			menu.addItem((item) =>
				item
					.setTitle(name)
					.setChecked(sort === current)
					.onClick(() => save(sort)),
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
	/* The styles keep it at whole pixels. */
	private width = () => Math.max(1, this.scroller.clientWidth);
	private offset = (i: number) => i * this.width() * (this.rtl() ? -1 : 1);
	/* Where the scroller is, counted in spaces: 1.5 is halfway from the second to the third.
	   It stops at the pixels of the screen, and when Obsidian is zoomed a space can start
	   between two of those, so near enough is there. */
	private position = () => {
		const at = Math.abs(this.scroller.scrollLeft) / this.width();
		const nearest = Math.round(at);
		return Math.abs(at - nearest) * this.width() < 1 ? nearest : at;
	};

	private hold(): void {
		this.glide = null;
		if (this.scroller.clientWidth) {
			this.held = this.width();
			this.scroller.scrollLeft = this.offset(this.index());
		}
		this.light(this.index(), this.index());
	}

	/* A swipe lights each space as it comes, and that is the current one from then on. A
	   picked one is lit from the start, and those passed on the way are not. */
	private follow(): void {
		/* At a new width, or none in a closed sidebar, the offset is still that of the old
		   one and says nothing. The spaces are held in place right after. */
		if (this.width() !== this.held) return;
		if (!this.glide) this.remember(Math.round(this.position()));
		this.light(this.index(), this.position());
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
		if (isOn !== this.isOn) this.startFade();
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

	private startFade(): void {
		this.fade = this.isStill() ? null : { look: this.worn, since: performance.now() };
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
