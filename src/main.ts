import { Notice, Plugin } from "obsidian";
import type { Modal, TAbstractFile } from "obsidian";
import { BASES_VIEW_TYPE, EMPTY_BASE, SpaceBasesView } from "./base-view.ts";
import { catchBlockEdits } from "./internals.ts";
import { SpacesSettingTab } from "./settings.ts";
import { ConfirmModal, NewSpaceModal, NotePicker, SpaceModal, SpacePicker } from "./space-editor.ts";
import { HOVER_SOURCE } from "./space-list.ts";
import { foldsKey, SpacesView, VIEW_TYPE } from "./spaces-view.ts";
import type { SpaceStyle } from "./style.ts";
import type { SortBy } from "./tree.ts";

/* A space shows a folder as it is, the notes a base finds, or handpicked ones. */
export interface Space {
	id: string;
	name: string;
	icon: string;
	/* What the window's frame wears while the space is in sight. Without one it
	   keeps the theme's own. */
	style?: SpaceStyle;
	kind: "folder" | "base" | "handpick";
	/* Of the folder, or of the .base file. A base with no path is the space's own;
	   a handpicked space has none. */
	path: string;
	/* Name of the view in a .base file; empty means its first. */
	view: string;
	/* The space's own base, as a .base file would hold it. It is kept while the
	   space shows something else, so going back finds the filters again. */
	base?: string;
	/* Paths of the notes and folders picked by hand; kept in the same way. One
	   that is missing stays, as a note may come back, by sync for one. */
	picks?: string[];
	/* How a folder or picks are sorted; a base sorts itself. */
	sort?: SortBy;
}

const holds = (space: Space, { path }: TAbstractFile) => !!space.picks?.includes(path);

interface Settings {
	spaces: Space[];
	noteStyle: "compact" | "spacious";
	showName: boolean;
	/* The pane is put in the sidebar once; after that its place is the user's. */
	placed: boolean;
}

const DEFAULTS: Settings = { spaces: [], noteStyle: "compact", showName: true, placed: false };

export default class SidebarSpacesPlugin extends Plugin {
	declare settings: Settings;
	private tab!: SpacesSettingTab;

	async onload(): Promise<void> {
		this.useSettings(await this.loadData());

		const bases = this.registerBasesView(BASES_VIEW_TYPE, {
			name: "Sidebar space",
			icon: "lucide-gallery-horizontal-end",
			factory: (controller, el) => new SpaceBasesView(controller, el),
		});
		if (!bases) new Notice("Sidebar Spaces needs the Bases core plugin. Turn it on, then reload this plugin.");

		this.registerMarkdownPostProcessor(catchBlockEdits, -1000);
		this.registerView(VIEW_TYPE, (leaf) => new SpacesView(leaf, this));
		this.registerHoverLinkSource(HOVER_SOURCE, { display: "Sidebar Spaces", defaultMod: true });
		this.addSettingTab((this.tab = new SpacesSettingTab(this)));

		this.addCommand({ id: "open", name: "Show spaces", callback: () => void this.reveal() });
		this.addCommand({ id: "next", name: "Next space", callback: () => this.eachView((view) => view.step(1)) });
		this.addCommand({ id: "previous", name: "Previous space", callback: () => this.eachView((view) => view.step(-1)) });
		this.addCommand({ id: "new", name: "New space", callback: () => this.promptNewSpace() });
		this.addCommand({
			id: "add-note",
			name: "Add current note to a space",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const spaces = file ? this.handpicked().filter((space) => !holds(space, file)) : [];
				if (!file || !spaces.length) return false;
				if (!checking) this.openDialog(new SpacePicker(this.app, spaces, "Add to space", (to) => this.addPick(file.path, to).then(() => new Notice(`Added to ${to.name}.`))));
				return true;
			},
		});
		this.addCommand({
			id: "move-note",
			name: "Move current note to another space",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const from = file && this.spaceHolding(file);
				if (!from || this.handpicked().length < 2) return false;
				if (!checking) this.promptMovePick(file, from);
				return true;
			},
		});
		this.addCommand({
			id: "remove-note",
			name: "Remove current note from its space",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const from = file && this.spaceHolding(file);
				if (!from) return false;
				if (!checking) void this.removePick(file, from).then(() => new Notice(`Removed from ${from.name}.`));
				return true;
			},
		});
		for (const space of this.settings.spaces) this.addSpaceCommand(space);

		this.app.workspace.onLayoutReady(async () => {
			if (!this.settings.placed) {
				this.settings.placed = true;
				await this.saveData(this.settings);
				await this.reveal();
			}
			/* A pane out of sight is not made until it is opened, but its style is on
			   the whole window. */
			if (this.settings.spaces.some((space) => space.style)) {
				for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) void leaf.loadIfDeferred();
			}
			/* After layout, so the startup scan is not taken for renames. */
			this.registerEvent(this.app.vault.on("rename", (file, old) => void this.followRename(file.path, old)));
		});
	}

	/* What the file last held, as far as is known here, to tell a change made elsewhere. */
	private written = "";
	private writing: Promise<void> = Promise.resolve();

	saveData(data: unknown): Promise<void> {
		this.written = JSON.stringify(data);
		return (this.writing = super.saveData(data));
	}

	async onExternalSettingsChange(): Promise<void> {
		/* Obsidian writes a file first and sets its time after. When it looks in
		   between, it takes the plugin's own save for one from outside. So this
		   reads the file once no save is under way. */
		let last: Promise<void>;
		let found: unknown;
		do {
			last = this.writing;
			await last.catch(() => undefined);
			found = await this.loadData();
		} while (last !== this.writing);
		if (JSON.stringify(found) === this.written) return;
		/* It holds a space from the settings being replaced. */
		this.dialog?.close();
		for (const space of this.settings.spaces) this.removeCommand(`go-to-${space.id}`);
		this.useSettings(found);
		for (const space of this.settings.spaces) this.addSpaceCommand(space);
		this.syncViews();
		this.tab.update();
	}

	private useSettings(found: unknown): void {
		/* Loaded counts as well as saved, or a change back to the last save would be missed. */
		this.written = JSON.stringify(found);
		const saved = found as Partial<Settings> | null;
		this.settings = { ...DEFAULTS, ...saved, spaces: saved?.spaces ?? [] };
	}

	/* --- spaces ------------------------------------------------------------ */

	/* A dialog left open by an unloaded plugin would go on saving old settings. */
	private dialog: Modal | null = null;

	private openDialog(dialog: Modal): void {
		this.dialog = dialog;
		dialog.open();
	}

	onunload(): void {
		this.dialog?.close();
	}

	promptNewSpace(): void {
		this.openDialog(new NewSpaceModal(this));
	}

	editSpace(space: Space): void {
		this.openDialog(new SpaceModal(this, space));
	}

	async addSpace(space: Space): Promise<void> {
		space.id = crypto.randomUUID().slice(0, 8);
		this.settings.spaces.push(space);
		this.addSpaceCommand(space);
		await this.commit();
		this.eachView((view) => view.goTo(space.id));
	}

	async updateSpace(space: Space, change: Partial<Omit<Space, "id">>): Promise<void> {
		Object.assign(space, change);
		if (change.name) this.addSpaceCommand(space);
		await this.commit();
	}

	async moveSpace(from: number, to: number): Promise<void> {
		const { spaces } = this.settings;
		spaces.splice(to, 0, ...spaces.splice(from, 1));
		await this.commit();
	}

	confirmRemoveSpace(index: number): void {
		const space = this.settings.spaces[index];
		if (!space) return;
		/* The settings list has already dropped the row. */
		this.tab.update();
		this.openDialog(
			new ConfirmModal(this.app, `Delete “${space.name}”?`, this.fate(space), "Delete", () => this.removeSpace(this.settings.spaces.indexOf(space))),
		);
	}

	/* What deleting a space takes with it: only a base of its own or its picks,
	   which live in these settings. A folder or a .base file is the user's, so it stays. */
	private fate({ kind, path, base }: Space): string {
		if (kind === "base" && !path) return "Its custom base will be deleted too. Your notes are safe.";
		const file = this.app.vault.getAbstractFileByPath(path);
		const kept =
			kind === "handpick"
				? "Its list of picks will be deleted too. Your notes and folders are safe."
				: !file
					? "Your notes are safe."
					: kind === "base"
						? `${file.name} and your notes are safe.`
						: path === "/"
							? "Your notes and folders are safe."
							: `The folder ${file.name} and its notes are safe.`;
		/* Set up earlier, and kept in case the space went back to it. */
		return base && base !== EMPTY_BASE ? `${kept} Its earlier custom base will be deleted.` : kept;
	}

	async removeSpace(index: number): Promise<void> {
		if (index < 0) return;
		const [space] = this.settings.spaces.splice(index, 1);
		if (!space) return;
		this.removeCommand(`go-to-${space.id}`);
		this.app.saveLocalStorage(foldsKey(space), null);
		await this.commit();
	}

	async openBase(space: Space): Promise<void> {
		const file = this.app.vault.getFileByPath(space.path);
		if (file) await this.app.workspace.getLeaf("tab").openFile(file);
	}

	/* A renamed folder reports everything inside it too. */
	private async followRename(path: string, old: string): Promise<void> {
		const moved = this.settings.spaces.filter((space) => space.path === old || space.picks?.includes(old));
		if (!moved.length) return;
		for (const space of moved) {
			if (space.path === old) space.path = path;
			if (space.picks) space.picks = [...new Set(space.picks.map((pick) => (pick === old ? path : pick)))];
		}
		await this.commit();
	}

	/* --- picks ------------------------------------------------------------- */

	handpicked(): Space[] {
		return this.settings.spaces.filter((space) => space.kind === "handpick");
	}

	/* The space in sight goes first, as a note can be in several. */
	private spaceHolding(file: TAbstractFile): Space | undefined {
		const holding = this.handpicked().filter((space) => holds(space, file));
		let current: Space | undefined;
		this.eachView((view) => (current ??= view.currentSpace));
		return holding.find((space) => space === current) ?? holding[0];
	}

	promptMovePick(file: TAbstractFile, from: Space): void {
		const spaces = this.handpicked().filter((space) => space !== from);
		this.openDialog(new SpacePicker(this.app, spaces, `Move from ${from.name} to`, (to) => this.movePick(file, from, to)));
	}

	promptAddPick(to: Space): void {
		this.openDialog(new NotePicker(this.app, to, (path) => this.addPick(path, to)));
	}

	private async addPick(path: string, to: Space): Promise<void> {
		await this.updateSpace(to, { picks: [...new Set([...(to.picks ?? []), path])] });
	}

	async removePick(file: TAbstractFile, from: Space): Promise<void> {
		await this.updateSpace(from, { picks: from.picks?.filter((path) => path !== file.path) });
	}

	/* Both spaces change in one save. The file itself stays where it is. */
	private async movePick(file: TAbstractFile, from: Space, to: Space): Promise<void> {
		from.picks = from.picks?.filter((path) => path !== file.path);
		to.picks = [...new Set([...(to.picks ?? []), file.path])];
		await this.commit();
		new Notice(`Moved from ${from.name} to ${to.name}.`);
	}

	private addSpaceCommand(space: Space): void {
		this.addCommand({
			id: `go-to-${space.id}`,
			name: `Go to ${space.name}`,
			callback: async () => {
				await this.reveal();
				this.eachView((view) => view.goTo(space.id));
			},
		});
	}

	/* The views go first: after a rename, waiting for the disk would leave them
	   looking for the old path. */
	private async commit(): Promise<void> {
		this.syncViews();
		this.tab.update();
		await this.saveData(this.settings);
	}

	/* --- the pane ----------------------------------------------------------- */

	private async reveal(): Promise<void> {
		await this.app.workspace.ensureSideLeaf(VIEW_TYPE, "left", { active: true, reveal: true });
	}

	syncViews(): void {
		this.eachView((view) => view.sync());
	}

	/* Shows a style that is being picked, or none; null goes back to the space in sight. */
	preview(picked: Pick<Space, "style"> | null): void {
		this.eachView((view) => view.preview(picked));
	}

	private eachView(run: (view: SpacesView) => void): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) if (leaf.view instanceof SpacesView) run(leaf.view);
	}
}
