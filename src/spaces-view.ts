/* The sidebar pane: spaces side by side, and a switcher at its foot.

   The swipe is the browser's own. The spaces sit in a horizontal scroller with
   CSS scroll snapping, so it follows the fingers, carries the momentum and
   lands without any code running. The plugin only reads where it landed. */
import { Component, ItemView, Menu, setIcon, setTooltip, TFolder } from "obsidian";
import type { TAbstractFile, WorkspaceLeaf } from "obsidian";
import { SpaceQuery } from "./base-view.ts";
import { renewGlass } from "./internals.ts";
import type SidebarSpacesPlugin from "./main.ts";
import type { Space } from "./main.ts";
import { PathWatch } from "./path-watch.ts";
import { SpaceList } from "./space-list.ts";
import { blend, lookOf, wearStyle } from "./style.ts";
import type { Look } from "./style.ts";

export const VIEW_TYPE = "sidebar-spaces";
const CURRENT_KEY = "sidebar-spaces-current";
export const foldsKey = (space: Space) => `sidebar-spaces-folds-${space.id}`;
const SWIPE_SLOP_PX = 10;
const DRAG_SLOP_PX = 5;

/* A space's pane, and its icon in the switcher. */
class Pane extends Component {
	readonly el: HTMLElement;
	readonly tab: HTMLElement = createDiv({ cls: "sidebar-spaces-tab clickable-icon", attr: { role: "tab" } });
	readonly list: SpaceList;
	private titleEl: HTMLElement;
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
		this.titleEl = this.el.createDiv({ cls: "sidebar-spaces-title", attr: { role: "button" } });
		this.list = this.addChild(new SpaceList(view.app, this.el, foldsKey(space), {
			addMenuItems: (menu, file) => view.addPickItems(menu, this.space, file),
			add: () => view.plugin.promptAddPick(this.space),
		}));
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
		this.tab.tabIndex = this.titleEl.tabIndex = this.list.scrollEl.tabIndex = this.list.addEl.tabIndex = current ? 0 : -1;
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
		this.register(() => wearStyle(this.app));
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
		const { spaces, noteStyle, showName } = this.plugin.settings;
		this.contentEl.toggleClass("is-spacious", noteStyle === "spacious");
		this.contentEl.toggleClass("has-no-names", !showName);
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
		const { win } = this.scroller;
		const still = win.document.hidden || win.matchMedia("(prefers-reduced-motion: reduce)").matches;
		this.scroller.scrollTo({ left: this.offset(i), behavior: still ? "instant" : "smooth" });
	}

	showSpaceMenu(at: MouseEvent | HTMLElement, space: Space): void {
		const menu = new Menu();
		const add = (section: string, title: string, icon: string, run: () => void) =>
			menu.addItem((item) => item.setSection(section).setTitle(title).setIcon(icon).onClick(run));
		add("space", "Edit space", "lucide-sliders-horizontal", () => this.plugin.editSpace(space));
		const source = space.path ? this.app.vault.getAbstractFileByPath(space.path) : null;
		const list = this.panes.get(space.id)?.list;
		if (space.kind === "base" && source) add("space", "Open base", "lucide-layout-list", () => void this.plugin.openBase(space));
		if (space.kind === "folder" && source instanceof TFolder && list) {
			add("space", "Collapse all folders", "lucide-chevrons-down-up", () => list.collapseAll());
			add("action", "New note", "lucide-edit", () => void list.createNote(source, false));
			add("action", "New folder", "lucide-folder-plus", () => void list.createFolder(source));
		}
		if (space.kind === "handpick") {
			const hasFolder = space.picks?.some((path) => this.app.vault.getFolderByPath(path));
			if (hasFolder && list) add("space", "Collapse all folders", "lucide-chevrons-down-up", () => list.collapseAll());
		}
		add("new", "New space", "lucide-plus", () => this.plugin.promptNewSpace());
		if ("clientX" in at) return void menu.showAtMouseEvent(at);
		const { left, bottom } = at.getBoundingClientRect();
		menu.showAtPosition({ x: left, y: bottom }, at.doc);
	}

	addPickItems(menu: Menu, space: Space, file: TAbstractFile): void {
		const { plugin } = this;
		const add = (title: string, icon: string, run: () => void) =>
			menu.addItem((item) => item.setSection("action").setTitle(title).setIcon(icon).onClick(run));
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
	   for as long as any space needs it. */
	private dress(active: number, position: number): void {
		const { glide, picked } = this;
		const { spaces } = this.plugin.settings;
		const look = (i: number) => lookOf((picked ?? spaces[i])?.style);
		const i = Math.floor(position);
		this.worn = glide ? blend(glide.look, look(active), (position - glide.at) / (active - glide.at)) : blend(look(i), look(i + 1), position - i);
		wearStyle(this.app, this.worn, look(active), [picked, ...spaces].some((space) => space?.style?.translucency));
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
