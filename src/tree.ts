/* What a space holds, turned into the rows of a list. Pure: no DOM and no
   Obsidian runtime, so it can be tested on its own. */
import type { TAbstractFile, TFile, TFolder } from "obsidian";
import { periodOf } from "./preview.ts";

export interface Item {
	file: TFile;
	title: string;
	detail: string;
}

export interface Group {
	/* Null when the base is not grouped. */
	label: string | null;
	items: Item[];
}

/* A folder is a place: all that is in it, as it is on disk. A base is a
   question: the notes that answer it, in the base's own order and groups. A
   handpicked space is a choice: these notes and folders, and nothing else. */
export type Content = { kind: "folder"; folder: TFolder; sort: SortBy } | { kind: "base"; groups: Group[] } | { kind: "handpick"; files: TAbstractFile[]; sort: SortBy };

/* The File Explorer's own ways to sort, in its own words. */
const byAlphabet = (a: TFile, b: TFile) => byName.compare(a.basename, b.basename);
const byModified = (a: TFile, b: TFile) => b.stat.mtime - a.stat.mtime;
const byCreated = (a: TFile, b: TFile) => b.stat.ctime - a.stat.ctime;
const SORTS = {
	alphabetical: byAlphabet,
	alphabeticalReverse: (a: TFile, b: TFile) => byAlphabet(b, a),
	byModifiedTime: byModified,
	byModifiedTimeReverse: (a: TFile, b: TFile) => byModified(b, a),
	byCreatedTime: byCreated,
	byCreatedTimeReverse: (a: TFile, b: TFile) => byCreated(b, a),
};
export type SortBy = keyof typeof SORTS;
export const SORT_NAMES: Record<SortBy, string> = {
	alphabetical: "File name (A to Z)",
	alphabeticalReverse: "File name (Z to A)",
	byModifiedTime: "Modified time (new to old)",
	byModifiedTimeReverse: "Modified time (old to new)",
	byCreatedTime: "Created time (new to old)",
	byCreatedTimeReverse: "Created time (old to new)",
};

/* The time a sort goes by, or null if it goes by name. */
export function timeOf({ stat }: TFile, by?: SortBy): number | null {
	if (by?.startsWith("byModifiedTime")) return stat.mtime;
	return by?.startsWith("byCreatedTime") ? stat.ctime : null;
}

/* How a list lays out its content: as a tree; as that tree with only the notes at its top,
   where a folder or group opens beside the list; or as cards, one for every note there is.
   With no folder or group to open beside it, the second is drawn as the third. */
export type Layout = "tree" | "folders" | "cards";

/* `pinned` is for the pins, which have no depth, and for what is in a pinned folder.
   `open` is null for what has nothing to unfold. Among cards, a heading is a date. */
export type Row = (
	| { kind: "heading"; id: string; depth: 0; open: boolean | null; label: string; items: Item[] }
	| { kind: "folder"; id: string; depth: number; open: boolean | null; folder: TFolder }
	| { kind: "file"; id: string; depth: number; item: Item }
) & { pinned?: true };
/* A row that other rows are in, and that can open beside the list. */
export type Branch = Exclude<Row, { kind: "file" }>;

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const headingId = (label: string) => `heading:${label}`;
export const folderId = (path: string) => `folder:${path}`;

const isBranch = (row: Row): row is Branch => row.kind !== "file";
export const titleOf = (row: Row) => (row.kind === "file" ? row.item.title : row.kind === "folder" ? row.folder.name : row.label);

/* `key` tells it apart from a row of the same note elsewhere in the list. */
const noteRow = (item: Item, depth = 0, key = item.file.path): Row => ({ kind: "file", id: `file:${key}`, depth, item });
const asPins = (rows: Row[]) => rows.map((row): Row => ({ ...row, pinned: true }));

const isFolder = (file: TAbstractFile): file is TFolder => "children" in file;
const isFile = (file: TAbstractFile): file is TFile => !isFolder(file);

/* `toggled` holds the ids that are not in their resting state: headings rest
   open, folders rest closed. */
type Toggled = Pick<ReadonlySet<string>, "has">;

/* The pins go first, in the order given, and are left out of the rest. A pinned
   folder brings along what is in it. */
export function buildRows(content: Content, toggled: Toggled, isListed: (file: TFile) => boolean, pins: TAbstractFile[] = [], layout: Layout = "tree"): Row[] {
	const held = pins.filter((pin) => contains(content, pin));
	const pinned = new Set(held.map((pin) => pin.path));
	if (content.kind === "base") {
		const items = new Map(content.groups.flatMap((group) => group.items.map((item) => [item.file.path, item] as const)));
		return [...asPins(held.flatMap(({ path }) => items.get(path) ?? []).map((item) => noteRow(item))), ...groupRows(content.groups, toggled, pinned, layout)];
	}
	const inOrder = (files: TAbstractFile[]) => sorted(files.filter((file) => !pinned.has(file.path)), content.sort);
	const ways = { inOrder, toggled, isListed, layout };
	const pinRows = asPins(fileRows(held, ways));
	if (content.kind === "folder") return [...pinRows, ...fileRows(inOrder(content.folder.children), ways)];
	/* A pick can also be inside a picked folder, and so be listed twice. The list
	   tells rows apart by id, so the pick and all in it get ids of their own. */
	const folders = content.files.filter(isFolder);
	const copyOf = ({ path }: TAbstractFile) => (folders.some((folder) => path.startsWith(`${folder.path}/`)) ? `\n${path}` : "");
	return [...pinRows, ...fileRows(inOrder(content.files), ways, copyOf)];
}

/* One row for every note in a folder, at any depth, or in a group, with the pins first.
   Sorted by time, the rest stand under their dates. */
export function buildCards(content: Content, isListed: (file: TFile) => boolean, pins: TAbstractFile[] = [], now = Date.now()): Row[] {
	const items: Item[] = content.kind === "base" ? content.groups.flatMap((group) => group.items) : [];
	/* What is in a subfolder says in which. */
	const walk = (files: TAbstractFile[], detail: string) => {
		for (const file of files) {
			if (isFolder(file)) walk(file.children, file.name);
			else if (isFile(file) && isListed(file)) items.push({ ...itemOf(file), detail });
		}
	};
	if (content.kind !== "base") walk(content.kind === "folder" ? content.folder.children : content.files, "");
	const held = new Set(pins.flatMap(({ path }) => items.find((item) => item.file.path === path) ?? []));
	const rows = asPins([...held].map((item) => noteRow(item)));
	const rest = items.filter((item) => !held.has(item));
	/* A base has sorted its own. */
	if (content.kind === "base") return [...rows, ...rest.map((item) => noteRow(item))];
	const by = content.sort;
	rest.sort((a, b) => SORTS[by](a.file, b.file) || byAlphabet(a.file, b.file));
	let last = "";
	for (const item of rest) {
		const time = timeOf(item.file, by);
		const label = time === null ? "" : periodOf(time, now);
		if (label !== last) rows.push({ kind: "heading", id: headingId(label), depth: 0, open: null, label, items: [] });
		last = label;
		rows.push(noteRow(item));
	}
	return rows;
}

/* What a folder or group shows when it is opened beside the list. */
export function contentOf(row: Branch, sort: SortBy): Content {
	return row.kind === "folder" ? { kind: "folder", folder: row.folder, sort } : { kind: "base", groups: [{ label: null, items: row.items }] };
}

/* The folder or group to show beside the list: the one chosen, also while it is folded
   away, or else the first. `all` gives the rows with every folder open. */
export function openedRow(rows: Row[], chosen: string | null, all: () => Row[]): Branch | null {
	const isChosen = (row: Row): row is Branch => isBranch(row) && row.id === chosen;
	return rows.find(isChosen) ?? (chosen ? all().find(isChosen) : null) ?? rows.find(isBranch) ?? null;
}

const itemOf = (file: TFile): Item => ({ file, title: file.basename, detail: "" });

/* Whether a path is that of a folder or note, or of something in it. */
export const isWithin = (path: string, top: string) => top === "/" || path === top || path.startsWith(`${top}/`);

/* Whether it is in the space, shown or not. A pin that is not, such as one that a
   base no longer returns, is left out. */
export function contains(content: Content, { path }: TAbstractFile): boolean {
	if (content.kind === "base") return content.groups.some((group) => group.items.some((item) => item.file.path === path));
	if (content.kind === "folder") return path !== content.folder.path && isWithin(path, content.folder.path);
	return content.files.some((file) => isWithin(path, file.path));
}

/* What `toggled` holds once every folder or heading is open, or every one is shut. */
export function toggledFor(content: Content, open: boolean): Set<string> {
	const restsOpen = content.kind === "base";
	if (open === restsOpen) return new Set();
	/* Built with all of them open, as a shut folder does not show those inside it. */
	const rows = buildRows(content, { has: () => !restsOpen }, () => false);
	return new Set(rows.filter(isBranch).map((row) => row.id));
}

/* As the File Explorer has it: folders first, always from A to Z, then files. */
function sorted(files: TAbstractFile[], by: SortBy): TAbstractFile[] {
	const folders = files.filter(isFolder).sort((a, b) => byName.compare(a.name, b.name));
	return [...folders, ...files.filter(isFile).sort(SORTS[by])];
}

interface Ways {
	/* What to show of a folder's files, and in which order. */
	inOrder: (files: TAbstractFile[]) => TAbstractFile[];
	toggled: Toggled;
	isListed: (file: TFile) => boolean;
	layout: Layout;
}

function fileRows(
	top: TAbstractFile[],
	{ inOrder, toggled, isListed, layout }: Ways,
	/* What to add to the ids of a top-level file, and of all in it. */
	copyOf: (file: TAbstractFile) => string = () => "",
): Row[] {
	const rows: Row[] = [];
	const walk = (files: TAbstractFile[], depth: number, copy?: string) => {
		for (const file of files) {
			const suffix = copy ?? copyOf(file);
			if (isFolder(file)) {
				const id = folderId(file.path) + suffix;
				const inside = layout === "tree" ? file.children : file.children.filter(isFolder);
				const open = layout !== "tree" && !inside.length ? null : toggled.has(id);
				rows.push({ kind: "folder", id, depth, open, folder: file });
				if (open) walk(inOrder(inside), depth + 1, suffix);
			} else if (isFile(file) && isListed(file)) {
				rows.push(noteRow(itemOf(file), depth, file.path + suffix));
			}
		}
	};
	walk(top, 0);
	return rows;
}

function groupRows(groups: Group[], toggled: Toggled, pinned: ReadonlySet<string>, layout: Layout): Row[] {
	const rows: Row[] = [];
	const seen = new Map<string | null, number>();
	for (const { label, items: all } of groups) {
		/* Two groups can read the same, such as [[A|X]] and [[X]]. The list tells
		   rows apart by id, so every one after the first is numbered. */
		const nth = (seen.get(label) ?? 0) + 1;
		seen.set(label, nth);
		const key = `${label ?? ""}${nth > 1 ? `\n${nth}` : ""}`;
		const items = all.filter((item) => !pinned.has(item.file.path));
		/* Pinning its last note takes the group away. */
		if (!items.length) continue;
		if (label !== null) {
			const id = headingId(key);
			const open = layout === "tree" ? !toggled.has(id) : null;
			rows.push({ kind: "heading", id, depth: 0, open, label, items });
			if (!open) continue;
		}
		const depth = label === null ? 0 : 1;
		for (const item of items) rows.push(noteRow(item, depth, `${key}:${item.file.path}`));
	}
	return rows;
}
