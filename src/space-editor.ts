/* Editing one space: its name and icon, and the folder or base it shows. A base
   comes with the real Bases toolbar on it. Settings and the sidebar's "Edit space" both open this. */
import { ButtonComponent, Component, FuzzySuggestModal, getIconIds, MarkdownRenderer, Modal, Platform, Setting, setIcon, TFile, TFolder } from "obsidian";
import type { App, FuzzyMatch } from "obsidian";
import { EMPTY_BASE, renderEditable, viewNames } from "./base-view.ts";
import type SidebarSpacesPlugin from "./main.ts";
import type { Space } from "./main.ts";
import { allOptions, drawOption, PickList } from "./pick-list.ts";
import type { Option } from "./pick-list.ts";
import { StylePicker } from "./style-picker.ts";
import type { SortBy } from "./tree.ts";

type Update = (change: Partial<Omit<Space, "id">>) => unknown;

/* What a space shows, and the tools of the base when it is one. The same for a
   space being made and one being edited; only where `update` keeps it differs. */
class SourceEditor extends Component {
	/* Settles once everything is drawn at its final height. */
	ready: Promise<void> = Promise.resolve();

	constructor(
		private plugin: SidebarSpacesPlugin,
		private el: HTMLElement,
		private space: Space,
		private update: Update,
		/* In a new space nothing is chosen yet, and each card shown is reported. */
		private onCard?: (kind: Space["kind"] | null) => void,
	) {
		super();
	}

	onload(): void {
		const { plugin, el, space, update, onCard } = this;
		const isNew = !!onCard;
		const pick = async ({ kind, path }: Source, picks?: string[]) => {
			const own = kind === "base" && !path;
			drawing = kind === "base";
			await update({ kind, path, view: "", ...(own && { base: space.base ?? EMPTY_BASE }), ...(picks && { picks }) });
			await show();
		};
		const chooser = new SourceChooser(plugin.app, el, isNew ? null : space, pick, isNew);
		const picksEl = el.createDiv("sidebar-spaces-fold is-folded is-still");
		let pickList: PickList | null = null;
		const sortEl = el.createDiv("sidebar-spaces-fold sidebar-spaces-sort is-folded is-still");
		new Setting(sortEl.createDiv("setting-group").createDiv("setting-items")).setName("Sort by").addDropdown((dropdown) =>
			dropdown
				.addOptions(SORT_NAMES)
				.setValue(space.sort ?? "alphabetical")
				.onChange((sort) => update({ sort: sort as SortBy })),
		);
		/* Only for a base, so it folds away as soon as the other card is chosen.
		   It unfolds once the base is drawn, to a height that then holds still. */
		const toolsEl = el.createDiv("sidebar-spaces-fold sidebar-spaces-tools is-folded is-still");
		let card: Space["kind"] | null = null;
		let drawn = false;
		let drawing = false;
		const fold = () => {
			/* The first time, the row waits for the base, so both open as one. */
			const { rowEl } = chooser;
			rowEl.toggleClass("is-folded", !card || card === "handpick" || (card === "base" && drawing && rowEl.hasClass("is-folded")));
			toolsEl.toggleClass("is-folded", card !== "base" || !drawn);
			picksEl.toggleClass("is-folded", card !== "handpick");
			/* With a folder, once there is one. */
			sortEl.toggleClass("is-folded", card !== "handpick" && !(card === "folder" && space.kind === card && space.path));
		};
		chooser.onShow = (kind) => {
			card = kind;
			if (kind === "handpick") {
				pickList ??= new PickList(plugin.app, picksEl, () => space.picks ?? [], (picks) => chooser.pick({ kind, path: "" }, picks));
			}
			fold();
			onCard?.(kind);
		};
		if (!isNew) chooser.onShow(space.kind);
		const viewRow = new Setting(toolsEl.createDiv("setting-group").createDiv("setting-items")).setName("View").setDesc("Which of the base's views this space shows.");
		const viewEl = viewRow.settingEl.parentElement!.parentElement!;
		const warningEl = toolsEl.createDiv({ cls: "sidebar-spaces-hint", text: "This version of Obsidian cannot save changes made here. Use an existing .base file instead." });
		const embedEl = toolsEl.createDiv("sidebar-spaces-embed");

		let shown: Component | null = null;
		const showViews = async () => {
			const names = space.path ? await viewNames(plugin.app, space) : [];
			viewRow.clear();
			viewEl.toggle(names.length > 1);
			viewRow.addDropdown((dropdown) => {
				for (const name of names) dropdown.addOption(name, name);
				dropdown.setValue(space.view || names[0] || "").onChange(async (view) => {
					await update({ view });
					await show();
				});
			});
		};
		const draw = async (owner: Component) => {
			if (space.path) {
				/* An ordinary embedded base: Bases draws it and saves it. */
				const view = /[[\]|#^]/.test(space.view) ? "" : space.view;
				await MarkdownRenderer.render(plugin.app, `![[${space.path}${view ? `#${view}` : ""}]]`, embedEl, "", owner);
				return;
			}
			/* A block of its own each time, so a late save knows where it is from. */
			const saves = await renderEditable(plugin.app, space.base ?? EMPTY_BASE, embedEl.createDiv(), owner, (base) => void update({ base }));
			warningEl.toggle(!saves);
		};
		const show = async () => {
			drawn = space.kind === "base" && (!space.path || !!plugin.app.vault.getFileByPath(space.path));
			/* A base of its own has one view, so nothing about views is shown. */
			el.closest(".modal-container")?.toggleClass("is-own-base", drawn && !space.path);
			/* What is folding away keeps its contents until it is needed again. */
			if (!drawn) return fold();
			await showViews();
			if (shown) this.removeChild(shown);
			const owner = (shown = this.addChild(new Component()));
			/* Holds the panel's height while one base replaces another. */
			embedEl.setCssStyles({ minHeight: `${embedEl.offsetHeight}px` });
			embedEl.empty();
			warningEl.hide();
			try {
				await draw(owner);
			} finally {
				embedEl.setCssStyles({ minHeight: "" });
				drawing = false;
				fold();
			}
		};
		/* A .base file's view sizes itself a little after it is drawn, so wait for
		   its height to hold still. Only from then on does the fold move: what is
		   there at the start is simply there. */
		const settle = async () => {
			const start = Date.now();
			let height = -1;
			let since = start;
			while (Date.now() - since < 100 && Date.now() - start < 400) {
				if (embedEl.offsetHeight !== height) {
					height = embedEl.offsetHeight;
					since = Date.now();
				}
				await sleep(16);
			}
		};
		this.ready = show()
			.then(() => (drawn && space.path ? settle() : undefined))
			.finally(() => {
				for (const foldEl of [chooser.rowEl, picksEl, sortEl, toolsEl]) {
					/* Read, so that it takes its place before it may move. */
					void foldEl.offsetHeight;
					foldEl.removeClass("is-still");
				}
			});
	}
}

class SpaceEditor extends Component {
	ready: Promise<void> = Promise.resolve();

	constructor(
		private plugin: SidebarSpacesPlugin,
		private el: HTMLElement,
		private space: Space,
	) {
		super();
	}

	onload(): void {
		const { plugin, el, space } = this;
		const update: Update = (change) => {
			/* A space still under the icon of its old kind takes that of the new one. */
			const { kind = space.kind } = change;
			if (kind !== space.kind && space.icon === KINDS[space.kind].icon) {
				const { icon } = KINDS[kind];
				change = { ...change, icon };
				identity.setIcon(icon);
			}
			return plugin.updateSpace(space, change);
		};
		const identity = new IdentityField(plugin.app, el, space, {
			onIcon: (icon) => update({ icon }),
			onName: (name) => name.trim() && update({ name: name.trim() }),
		});
		this.addChild(new StylePicker(plugin, identity.rowEl, space.style, update));
		this.ready = this.addChild(new SourceEditor(plugin, el, space, update)).ready;
	}
}

/* A base with an empty path is the space's own. Handpicked spaces have no path. */
type Source = Pick<Space, "kind" | "path">;

function place(app: App, path: string): string {
	if (path === "/") return `${app.vault.getName()} (whole vault)`;
	return app.vault.getAbstractFileByPath(path) ? path : `${path} (not found)`;
}

/* A space's icon and name, as one field across the dialog. Its style goes at the end. */
class IdentityField {
	readonly rowEl: HTMLElement;
	readonly nameEl: HTMLInputElement;
	private iconEl: HTMLElement;

	constructor(
		app: App,
		el: HTMLElement,
		{ name, icon }: Pick<Space, "name" | "icon">,
		on: { onIcon(icon: string): unknown; onName(name: string): unknown; onEnter?(): unknown },
	) {
		const rowEl = (this.rowEl = el.createDiv("sidebar-spaces-identity"));
		this.iconEl = rowEl.createEl("button", { cls: "sidebar-spaces-icon-button", attr: { "aria-label": "Change icon" } });
		this.iconEl.addEventListener("click", () =>
			new IconPicker(app, (picked) => {
				this.setIcon(picked);
				void on.onIcon(picked);
			}).open(),
		);
		this.setIcon(icon);
		this.nameEl = rowEl.createEl("input", { type: "text", value: name, placeholder: "Untitled Space", attr: { "aria-label": "Space name", spellcheck: "false" } });
		this.nameEl.addEventListener("input", () => void on.onName(this.nameEl.value));
		this.nameEl.addEventListener("focus", () => rowEl.addClass("is-focused"));
		this.nameEl.addEventListener("blur", () => rowEl.removeClass("is-focused"));
		this.nameEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && !evt.isComposing) void on.onEnter?.();
		});
	}

	setIcon(icon: string): void {
		setIcon(this.iconEl, icon);
	}
}

const KINDS = {
	folder: { name: "Folder", icon: "lucide-folder", desc: "Everything under a folder." },
	base: { name: "Base", icon: "lucide-list-filter", desc: "Notes that match your filters." },
	handpick: { name: "Handpick", icon: "lucide-list-checks", desc: "Notes and folders you pick." },
};

/* In the File Explorer's words. */
const SORT_NAMES: Record<SortBy, string> = {
	alphabetical: "File name (A to Z)",
	alphabeticalReverse: "File name (Z to A)",
	byModifiedTime: "Modified time (new to old)",
	byModifiedTimeReverse: "Modified time (old to new)",
	byCreatedTime: "Created time (new to old)",
	byCreatedTimeReverse: "Created time (old to new)",
};

/* The one question a space asks: a folder, a base, or picks? Three cards to choose
   the kind, and under them a row to choose which folder or base. */
class SourceChooser {
	onShow: ((kind: Space["kind"] | null) => void) | null = null;
	private cards: Record<Space["kind"], HTMLElement>;
	private row: Setting;
	readonly rowEl: HTMLElement;

	constructor(
		private app: App,
		el: HTMLElement,
		private picked: Source | null,
		private onPick: (source: Source, picks?: string[]) => unknown,
		/* In a new space, choosing "Base" or "Handpick" is enough. */
		private isNew = false,
	) {
		const cardsEl = el.createDiv({ cls: "sidebar-spaces-kinds", attr: { role: "radiogroup" } });
		const card = (kind: Space["kind"]) => {
			const cardEl = cardsEl.createEl("button", { cls: "sidebar-spaces-kind", attr: { role: "radio" } });
			const nameEl = cardEl.createDiv("sidebar-spaces-kind-name");
			setIcon(nameEl.createSpan("sidebar-spaces-kind-icon"), KINDS[kind].icon);
			nameEl.createSpan({ text: KINDS[kind].name });
			cardEl.createDiv({ cls: "sidebar-spaces-kind-desc", text: KINDS[kind].desc });
			cardEl.addEventListener("click", () => {
				if (kind !== "folder" && this.isNew && this.picked?.kind !== kind) this.pick({ kind, path: "" });
				else this.show(kind);
			});
			return cardEl;
		};
		this.cards = { folder: card("folder"), base: card("base"), handpick: card("handpick") };
		this.rowEl = el.createDiv("setting-group sidebar-spaces-fold is-folded is-still");
		this.row = new Setting(this.rowEl.createDiv("setting-items"));
		this.rowEl.toggleClass("is-folded", !picked || picked.kind === "handpick");
		this.show(picked?.kind ?? null);
	}

	pick(source: Source, picks?: string[]): void {
		this.picked = source;
		void this.onPick(source, picks);
		this.show(source.kind);
	}

	private show(kind: Space["kind"] | null): void {
		for (const [name, el] of Object.entries(this.cards)) {
			el.toggleClass("is-selected", name === kind);
			el.setAttr("aria-checked", name === kind);
		}
		this.onShow?.(kind);
		const { app, row } = this;
		/* Picks have a list of their own instead of this row. */
		if (!kind || kind === "handpick") return;
		const chosen = this.picked?.kind === kind ? this.picked : null;
		row.clear();
		row.setName(KINDS[kind].name);
		if (kind === "folder") {
			row.setDesc(chosen ? place(app, chosen.path) : "Which folder should it show?");
			row.addButton((button) => {
				button.setButtonText(chosen ? "Change" : "Choose folder");
				if (!chosen) button.setCta();
				button.onClick(() => new FolderPicker(app, (folder) => this.pick({ kind, path: folder.path })).open());
			});
			return;
		}
		row.setDesc(
			!chosen
				? "Set filters just for this space, or follow a .base file you have."
				: chosen.path
					? place(app, chosen.path)
					: "Using the base below for this space. Saved in plugin's settings.",
		);
		if (!chosen || chosen.path) {
			row.addButton((button) => button.setButtonText(chosen ? "Use custom space base instead" : "Just for this space").onClick(() => this.pick({ kind, path: "" })));
		}
		row.addButton((button) =>
			button.setButtonText(chosen?.path ? "Use another .base file" : "Or, use an existing .base file").onClick(() => new BasePicker(app, (file) => this.pick({ kind, path: file.path })).open()),
		);
	}
}

export class SpaceModal extends Modal {
	private editor: SpaceEditor | null = null;

	constructor(
		private plugin: SidebarSpacesPlugin,
		private space: Space,
	) {
		super(plugin.app);
	}

	onOpen(): void {
		this.containerEl.addClass("sidebar-spaces-dialog");
		this.modalEl.addClass("sidebar-spaces-modal");
		this.setTitle("Edit space");
		this.editor = new SpaceEditor(this.plugin, this.contentEl, this.space);
		this.editor.load();
		/* Seen only when complete, or soon after if a base is slow. */
		this.modalEl.addClass("is-loading");
		const reveal = () => this.modalEl.removeClass("is-loading");
		void this.editor.ready.finally(reveal);
		window.setTimeout(reveal, 300);
	}

	onClose(): void {
		this.editor?.unload();
		this.contentEl.empty();
	}
}

export class NewSpaceModal extends Modal {
	private nameEl: HTMLInputElement | null = null;
	private source: SourceEditor | null = null;
	private style: StylePicker | null = null;

	constructor(private plugin: SidebarSpacesPlugin) {
		super(plugin.app);
	}

	onOpen(): void {
		const { app, contentEl, plugin } = this;
		/* Kept here until "Create", then it becomes the space itself: an edit
		   that Bases saves a moment late still lands in it. */
		const space: Space = { id: "", name: "", icon: "", kind: "folder", path: "", view: "" };
		let created = false;
		let picked = false;
		let card: Space["kind"] | null = null;
		let suggested = "";
		let createButton: ButtonComponent;
		const ready = () => picked && card === space.kind && !!space.name.trim();
		const refresh = () => createButton.setDisabled(!ready());
		const create = async () => {
			if (created || !ready()) return;
			created = true;
			space.name = space.name.trim();
			space.icon ||= KINDS[space.kind].icon;
			this.close();
			await plugin.addSpace(space);
		};
		const update: Update = (change) => {
			if (created) return plugin.updateSpace(space, change);
			Object.assign(space, change);
			if (!change.kind) return;
			picked = true;
			/* The name follows the choice until it is typed over. */
			if (space.name === suggested) {
				const file = space.path ? app.vault.getAbstractFileByPath(space.path) : null;
				suggested = file instanceof TFile ? file.basename : file ? file.name || app.vault.getName() : "";
				identity.nameEl.value = space.name = suggested;
			}
			refresh();
		};

		this.containerEl.addClass("sidebar-spaces-dialog");
		this.modalEl.addClass("sidebar-spaces-modal", "is-new");
		this.setTitle("New space");
		const identity = new IdentityField(app, contentEl, { name: "", icon: "lucide-star" }, {
			onIcon: (icon) => (space.icon = icon),
			onName: (name) => {
				space.name = name;
				refresh();
			},
			onEnter: () => void create(),
		});
		this.style = new StylePicker(plugin, identity.rowEl, undefined, update);
		this.style.load();
		contentEl.createDiv({ cls: "sidebar-spaces-hint", text: "What should this space show?" });
		this.source = new SourceEditor(plugin, contentEl, space, update, (kind) => {
			card = kind;
			/* The icon goes with the card until one is picked. */
			if (kind && !space.icon) identity.setIcon(KINDS[kind].icon);
			refresh();
		});
		this.source.load();
		new Setting(contentEl).setClass("sidebar-spaces-footer").addButton((button) => {
			createButton = button
				.setButtonText("Create")
				.setCta()
				.setDisabled(true)
				.onClick(() => void create());
		});
		this.nameEl = identity.nameEl;
	}

	/* Once open, a dialog focuses its first control, which is the icon. On a
	   phone the keyboard would cover the choice, and the name follows from it. */
	open(): void {
		super.open();
		if (!Platform.isPhone) this.nameEl?.focus();
	}

	onClose(): void {
		this.source?.unload();
		this.style?.unload();
		this.contentEl.empty();
	}
}

export class ConfirmModal extends Modal {
	constructor(app: App, title: string, text: string, action: string, run: () => unknown) {
		super(app);
		this.setTitle(title);
		this.setContent(text);
		this.modalEl.addClass("sidebar-spaces-confirm");
		/* Cancel comes first, so it has the focus and Return is safe. */
		const buttonsEl = this.modalEl.createDiv("sidebar-spaces-confirm-buttons");
		new ButtonComponent(buttonsEl).setButtonText("Cancel").onClick(() => this.close());
		new ButtonComponent(buttonsEl)
			.setButtonText(action)
			.setDestructive()
			.onClick(() => {
				this.close();
				void run();
			});
	}
}

/* An iPhone draws a plain picker as a native list. One that draws its own rows
   stays in the page, where styles.css keeps its end clear of the keyboard. */
abstract class Picker<T> extends FuzzySuggestModal<T> {
	constructor(app: App) {
		super(app);
		this.modalEl.addClass("sidebar-spaces-picker");
	}
	renderSuggestion(match: FuzzyMatch<T>, el: HTMLElement): void {
		super.renderSuggestion(match, el);
	}
}

class FolderPicker extends Picker<TFolder> {
	constructor(
		app: App,
		private onPick: (folder: TFolder) => unknown,
	) {
		super(app);
		this.setPlaceholder("Choose a folder");
	}
	getItems() {
		return this.app.vault.getAllFolders(true);
	}
	getItemText(folder: TFolder) {
		return folder.isRoot() ? `${this.app.vault.getName()} (whole vault)` : folder.path;
	}
	onChooseItem(folder: TFolder) {
		void this.onPick(folder);
	}
}

class BasePicker extends Picker<TFile> {
	constructor(
		app: App,
		private onPick: (file: TFile) => unknown,
	) {
		super(app);
		this.setPlaceholder("Choose a base");
		this.emptyStateText = "This vault has no bases yet.";
	}
	getItems() {
		return this.app.vault.getFiles().filter((file) => file.extension === "base");
	}
	getItemText(file: TFile) {
		return file.path;
	}
	onChooseItem(file: TFile) {
		void this.onPick(file);
	}
}

/* One more note or folder for a space. */
export class NotePicker extends Picker<Option> {
	private options: Option[];

	constructor(
		app: App,
		{ name, picks }: Space,
		private onPick: (path: string) => unknown,
	) {
		super(app);
		this.options = allOptions(app).filter(({ path }) => !picks?.includes(path));
		this.setPlaceholder(`Add a note or folder to ${name}`);
	}
	getItems() {
		return this.options;
	}
	getItemText({ name, place }: Option) {
		return `${name} ${place}`;
	}
	onChooseItem({ path }: Option) {
		void this.onPick(path);
	}
	renderSuggestion({ item }: FuzzyMatch<Option>, el: HTMLElement): void {
		el.addClass("sidebar-spaces-icon-option");
		drawOption(el, item);
	}
}

export class SpacePicker extends Picker<Space> {
	constructor(
		app: App,
		private spaces: Space[],
		placeholder: string,
		private onPick: (space: Space) => unknown,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems() {
		return this.spaces;
	}
	getItemText(space: Space) {
		return space.name;
	}
	onChooseItem(space: Space) {
		void this.onPick(space);
	}
	renderSuggestion(match: FuzzyMatch<Space>, el: HTMLElement): void {
		el.addClass("sidebar-spaces-icon-option");
		setIcon(el.createSpan(), match.item.icon);
		super.renderSuggestion(match, el.createSpan());
	}
}

class IconPicker extends Picker<string> {
	constructor(
		app: App,
		private onPick: (icon: string) => unknown,
	) {
		super(app);
		this.setPlaceholder("Search icons");
	}
	getItems() {
		return getIconIds().filter((id) => id.startsWith("lucide-"));
	}
	getItemText(id: string) {
		return id.slice("lucide-".length).replaceAll("-", " ");
	}
	onChooseItem(id: string) {
		void this.onPick(id);
	}
	renderSuggestion(match: FuzzyMatch<string>, el: HTMLElement): void {
		el.addClass("sidebar-spaces-icon-option");
		setIcon(el.createSpan(), match.item);
		super.renderSuggestion(match, el.createSpan());
	}
}
