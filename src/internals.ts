/* Everything the plugin takes from Obsidian that is not in its public API, in
   one place. Each has a fallback, so losing one costs a nicety, not the list. */
import { Platform } from "obsidian";
import type { App, MarkdownPostProcessorContext, TAbstractFile, TFile, TFolder, WorkspaceLeaf } from "obsidian";

interface Draggable {
	type: string;
	/* Where it was picked up, if that place says so. */
	source?: unknown;
	file?: TAbstractFile;
	files?: TAbstractFile[];
}

export interface DropResult {
	action?: string;
	dropEffect: "move";
	hoverEl?: HTMLElement;
	hoverClass?: string;
}

interface DragManager {
	onDragStart(evt: DragEvent, source: Draggable): void;
	dragFile(evt: DragEvent, file: TFile, source?: unknown): Draggable;
	dragFolder(evt: DragEvent, folder: TFolder, source?: unknown): Draggable;
	updateSource(els: HTMLElement[], cls: string): void;
	handleDrop(
		el: HTMLElement,
		handler: (evt: DragEvent, source: Draggable | null, hovering: boolean) => DropResult | undefined,
		acceptOutside?: boolean,
	): void;
}

interface Internals {
	dragManager?: DragManager;
	viewRegistry?: { isExtensionRegistered?(extension: string): boolean };
	vault: { getConfig?(key: string): unknown };
	customCss?: { enableTranslucency?(): void; disableTranslucency?(): void };
}

type MainWindow = Window & { electronWindow?: { setVibrancy?(type: string): void } };

const inside = (app: App) => app as unknown as Internals;

export const dragManager = (app: App) => inside(app).dragManager;

/* Whether the File Explorer would list it: files Obsidian cannot open are
   hidden unless "Detect all file extensions" is on. */
export function isListed(app: App, file: TFile): boolean {
	const { viewRegistry, vault } = inside(app);
	return (viewRegistry?.isExtensionRegistered?.(file.extension) ?? true) || !!vault.getConfig?.("showUnsupportedFiles");
}

/* The width of the sidebar a pane is in, in pixels: sets it if one is given. Null where
   there is none to set: in a closed sidebar, the main area or a phone's drawer. */
export function sidebarWidth(leaf: WorkspaceLeaf, width?: number): number | null {
	const side = leaf.getRoot() as unknown as { collapsed?: boolean; size?: number; setSize?(width: number): void };
	if (side.collapsed !== false || !side.size || !side.setSize) return null;
	if (width) {
		side.setSize(width);
		void leaf.view.app.workspace.requestSaveLayout();
	}
	return side.size;
}

/* The sidebars of a phone or tablet. On an iPhone each is in a page of its own, so looking
   through the window's would not find them. */
export function drawersOf(app: App): HTMLElement[] {
	const { leftSplit, rightSplit } = app.workspace as unknown as Record<string, { containerEl?: HTMLElement } | null>;
	return [leftSplit, rightSplit].flatMap((side) => side?.containerEl ?? []);
}

/* Obsidian can only make a window of glass on a Mac. */
export function canBeGlass(app: App): boolean {
	const { customCss } = inside(app);
	return Platform.isDesktopApp && Platform.isMacOS && !!customCss?.enableTranslucency && !!customCss.disableTranslucency;
}

/* Does what the setting "Translucent window" does, without changing it, and with a
   clearer glass: Obsidian's own lets through a tenth of what is behind it in light
   mode, this one half. Off is back to what the setting says. */
export function setGlass(app: App, on: boolean): void {
	const { customCss, vault } = inside(app);
	const { body } = app.workspace.containerEl.doc;
	if (!canBeGlass(app) || on === body.hasClass("sidebar-spaces-glass")) return;
	body.toggleClass("sidebar-spaces-glass", on);
	if (on || vault.getConfig?.("translucency")) customCss?.enableTranslucency?.();
	else customCss?.disableTranslucency?.();
	if (on) (window as MainWindow).electronWindow?.setVibrancy?.("fullscreen-ui");
}

/* For when that setting is switched, which puts Obsidian's own glass in, or none. */
export function renewGlass(app: App): void {
	const { body } = app.workspace.containerEl.doc;
	if (!body.hasClass("sidebar-spaces-glass")) return;
	body.removeClass("sidebar-spaces-glass");
	setGlass(app, true);
}

/* --- a base drawn from text ----------------------------------------------- */

/* Bases saves a base in a code block by rewriting the note around it. A block
   drawn by the plugin is in no note, so Obsidian drops the edit. These two put
   the block in a "note" of its own, whose every change goes to `save`. */
interface Block {
	text: string;
	save(source: string): void;
	/* The way Bases saves, once the block is drawn. */
	replaceCode?(source: string): void;
	/* Set while `reachesBlock` sends a save of its own. */
	probe?: (text: string) => void;
}

interface BlockContext extends MarkdownPostProcessorContext {
	replace?(text: string): void;
	replaceCode?(source: string): void;
}

const blocks = new WeakMap<HTMLElement, Block>();

export function holdBlock(el: HTMLElement, text: string, save: (source: string) => void): Block {
	const block: Block = { text, save };
	blocks.set(el, block);
	return block;
}

/* Whether edits still arrive: sends the block, unchanged, the way Bases would
   and sees if it comes back whole. If not, edits would be lost in silence. */
export function reachesBlock(block: Block, source: string): boolean {
	let arrived = false;
	block.probe = (text) => (arrived = text === block.text);
	try {
		block.replaceCode?.(source);
	} catch {
		arrived = false;
	}
	delete block.probe;
	return arrived;
}

/* A post processor that has to run before the one of Bases. */
export function catchBlockEdits(el: HTMLElement, context: MarkdownPostProcessorContext): void {
	const block = blocks.get(el);
	const inner = context as BlockContext;
	if (!block) return;
	block.replaceCode = (source) => inner.replaceCode?.(source);
	inner.getSectionInfo = () => ({ text: block.text, lineStart: 0, lineEnd: block.text.split("\n").length - 1 });
	inner.replace = (text) => {
		if (block.probe) return block.probe(text);
		block.text = text;
		block.save(text.slice(text.indexOf("\n") + 1, text.lastIndexOf("\n")));
	};
}
