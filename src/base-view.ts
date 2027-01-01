/* The bridge to Bases. The plugin registers one Bases view type, and Bases does
   the rest: it reads the filters, runs the query and keeps it live.

   In a tab or a note the view draws its own list. In the sidebar the same view
   runs out of sight and hands its results to the space's list, which stays put
   while queries come and go. */
import { BasesView, Component, MarkdownRenderer, parseYaml, stringifyYaml } from "obsidian";
import type { App, BasesPropertyId, QueryController, Value } from "obsidian";
import { holdBlock, isListed, reachesBlock } from "./internals.ts";
import type { Space } from "./main.ts";
import { SpaceList } from "./space-list.ts";
import type { Group, Item } from "./tree.ts";

export const BASES_VIEW_TYPE = "sidebar-space";
const SINK_KEY = "sidebarSpacesSink";

/* What a new space of its own starts from: every note. */
export const EMPTY_BASE = `views:\n  - type: ${BASES_VIEW_TYPE}\n    name: Space\n`;

type Sink = (groups: Group[]) => void;
const sinks = new Map<string, Sink>();
let nextSink = 0;

export class SpaceBasesView extends BasesView {
	type = BASES_VIEW_TYPE;
	private list: SpaceList | null = null;

	constructor(
		controller: QueryController,
		private parentEl: HTMLElement,
	) {
		super(controller);
	}

	onDataUpdated(): void {
		const groups = this.groups();
		const key = this.config.get(SINK_KEY);
		if (typeof key === "string") {
			sinks.get(key)?.(groups);
			return;
		}
		this.list ??= this.addChild(new SpaceList(this.app, this.parentEl));
		this.list.setContent({ kind: "base", groups });
	}

	private groups(): Group[] {
		const [titleProp, ...detailProps] = this.config.getOrder();
		const read = (value: Value | null) => (value?.isTruthy() ? plain(value.toString()) : "");
		const groups: Group[] = [];
		const grouped = this.data.groupedData;
		for (const group of grouped) {
			const items: Item[] = [];
			for (const entry of group.entries) {
				if (!isListed(this.app, entry.file)) continue;
				items.push({
					file: entry.file,
					title: (titleProp && !isName(titleProp) && read(entry.getValue(titleProp))) || entry.file.basename,
					detail: detailProps
						.map((prop) => read(entry.getValue(prop)))
						.filter(Boolean)
						.join(" · "),
				});
			}
			if (!items.length) continue;
			const label = (group.hasKey() && group.key && plain(group.key.toString())) || null;
			groups.push({ label: label ?? (grouped.length > 1 ? "Other" : null), items });
		}
		return groups;
	}
}

const isName = (prop: BasesPropertyId) => prop === "file.name" || prop === "file.basename" || prop === "file.file";

/* [[Note|Alias]] reads as Alias, [[Note]] as Note. */
const plain = (text: string) => text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").trim();

/* A base as a code block, fenced past any fence inside it. */
function fenced(source: string): string {
	const fence = "~".repeat(Math.max(4, ...(source.match(/~+/g) ?? []).map((run) => run.length)) + 1);
	return `${fence}base\n${source.trimEnd()}\n${fence}`;
}

/* Draws the base of a space, toolbar and all. A .base file is an ordinary embed, which
   Bases saves itself; the text of a space's own base goes to `save`. Says whether edits
   reach what the space shows. */
export async function renderEditable(app: App, { path, view, base = EMPTY_BASE }: BaseSource & Pick<Space, "view">, el: HTMLElement, owner: Component, save: (base: string) => void): Promise<boolean> {
	if (path) {
		/* With one of these in its name, a view cannot be linked to. */
		const linked = /[[\]|#^]/.test(view) ? "" : view;
		await MarkdownRenderer.render(app, `![[${path}${linked ? `#${linked}` : ""}]]`, el, "", owner);
		return linked === view && !!app.vault.getFileByPath(path);
	}
	const text = fenced(base);
	const block = holdBlock(el, text, save);
	await MarkdownRenderer.render(app, text, el, "", owner);
	return reachesBlock(block, base.trimEnd());
}

/* Opens the popup Bases sorts with at `el`, which is a button, and says whether it could.
   The popup hangs from a button in the toolbar of a base. So a base is drawn out of sight
   for as long as it is open, and that button goes right under `el`. */
export async function openSort(app: App, space: BaseSource & Pick<Space, "view">, el: HTMLElement, owner: Component, save: (base: string) => void): Promise<boolean> {
	/* Already open, it closes by itself on a click outside of it, as this one is. */
	if (el.querySelector(".sidebar-spaces-sorter")) return true;
	const host = el.createDiv("sidebar-spaces-sorter");
	const drawn = owner.addChild(new Component());
	drawn.register(() => host.remove());
	const saves = await renderEditable(app, space, host.createDiv(), drawn, save);
	/* An embed is there a little later. */
	let button: HTMLElement | null = null;
	for (let i = 0; saves && i < 60 && !(button = host.querySelector(".bases-toolbar-sort-menu .text-icon-button")); i++) await sleep(16);
	if (!button || !host.isConnected) {
		owner.removeChild(drawn);
		return false;
	}
	const sortEl = button;
	host.append(sortEl);
	const watch = new MutationObserver(() => {
		const open = sortEl.hasClass("has-active-menu");
		el.toggleClass("has-active-menu", open);
		if (!open) owner.removeChild(drawn);
	});
	watch.observe(sortEl, { attributeFilter: ["class"] });
	drawn.register(() => watch.disconnect());
	/* A click outside closes one menu at a time, the inner one first. Bases closes both,
	   as it still does in the dialog and in notes, but leaves alone a click already taken. */
	drawn.registerDomEvent(el.win, "mousedown", (evt) => {
		const inside = (evt.target as Element).closest(".suggestion-container, .bases-toolbar-menu");
		if (inside || !el.doc.querySelector(".suggestion-container")) return;
		evt.preventDefault();
		/* The inner one closes as it loses the focus. */
		(el.doc.activeElement as HTMLElement | null)?.blur();
	}, { capture: true });
	sortEl.click();
	return true;
}

/* --- running a space's base ----------------------------------------------- */

interface BaseConfig {
	views?: { type?: string; name?: string }[];
}

/* Where a base is: in a .base file, or, without a path, in `base` itself. */
type BaseSource = Pick<Space, "path" | "base">;

async function readBase(app: App, { path, base }: BaseSource): Promise<BaseConfig | null> {
	const file = path ? app.vault.getFileByPath(path) : null;
	if (path && !file) return null;
	const parsed: unknown = parseYaml(file ? await app.vault.cachedRead(file) : (base ?? EMPTY_BASE)) ?? {};
	if (typeof parsed !== "object") throw new Error("not a base");
	return parsed;
}

/* The names of the views in a base; empty when it cannot be read. */
export async function viewNames(app: App, source: BaseSource): Promise<string[]> {
	try {
		return ((await readBase(app, source))?.views ?? []).flatMap((view) => (view.name ? [view.name] : []));
	} catch {
		return [];
	}
}

/* Runs one view of a base for as long as it is loaded, whatever layout that
   view has, and passes every result on. The .base file is only ever read: its
   one writer is Bases itself. */
export class SpaceQuery extends Component {
	private key = `sink-${nextSink++}`;

	constructor(
		private app: App,
		private hostEl: HTMLElement,
		private from: BaseSource,
		private view: string,
		private onResults: Sink,
		private onProblem: (message: string) => void,
	) {
		super();
	}

	onload(): void {
		sinks.set(this.key, (groups) => this.onResults(groups));
		this.register(() => sinks.delete(this.key));
		void this.run();
	}

	private async run(): Promise<void> {
		const { path } = this.from;
		const name = path ? path.slice(path.lastIndexOf("/") + 1) : "This space's base";
		let source: string;
		try {
			const base = await readBase(this.app, this.from);
			if (!base) return this.fail(`${path} is missing.`);
			const views = base.views ?? [];
			const view = this.view ? views.find((v) => v.name === this.view) : (views[0] ?? {});
			if (!view) return this.fail(`${name} has no view named “${this.view}”.`);
			source = stringifyYaml({
				...base,
				views: [{ ...view, name: view.name ?? "Space", type: BASES_VIEW_TYPE, [SINK_KEY]: this.key }],
			});
		} catch {
			return this.fail(`${name} could not be read.`);
		}
		if (!this.isLoaded()) return;
		const el = this.hostEl.createDiv();
		this.register(() => el.remove());
		await MarkdownRenderer.render(this.app, fenced(source), el, path, this);
		/* Bases writes what is wrong with a filter where the list would be. */
		const error = el.querySelector(".bases-error")?.textContent;
		if (error) this.fail(error);
		else if (!el.querySelector(".bases-view")) this.fail("Turn on the Bases core plugin to use spaces.");
	}

	private isLoaded = () => sinks.has(this.key);

	private fail(message: string): void {
		if (this.isLoaded()) this.onProblem(message);
	}
}
