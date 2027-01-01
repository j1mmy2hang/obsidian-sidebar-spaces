/* What a space holds, turned into the rows of a list. Pure: no DOM and no
   Obsidian runtime, so it can be tested on its own. */
import type { TAbstractFile, TFile, TFolder } from "obsidian";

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
export type Content = { kind: "folder"; folder: TFolder; sort?: SortBy } | { kind: "base"; groups: Group[] } | { kind: "handpick"; files: TAbstractFile[]; sort?: SortBy };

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

/* `pinned` is for the pins, which have no depth, and for what is in a pinned folder. */
export type Row = (
	| { kind: "heading"; id: string; depth: 0; open: boolean; label: string }
	| { kind: "folder"; id: string; depth: number; open: boolean; folder: TFolder }
	| { kind: "file"; id: string; depth: number; item: Item }
) & { pinned?: true };

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const headingId = (label: string) => `heading:${label}`;
export const folderId = (path: string) => `folder:${path}`;

const isFolder = (file: TAbstractFile): file is TFolder => "children" in file;
const isFile = (file: TAbstractFile): file is TFile => !isFolder(file);

/* `toggled` holds the ids that are not in their resting state: headings rest
   open, folders rest closed. */
type Toggled = Pick<ReadonlySet<string>, "has">;

/* The pins go first, in the order given, and are left out of the rest. A pinned
   folder brings along what is in it. */
export function buildRows(content: Content, toggled: Toggled, isListed: (file: TFile) => boolean, pins: TAbstractFile[] = []): Row[] {
	const held = pins.filter((pin) => contains(content, pin));
	const pinned = new Set(held.map((pin) => pin.path));
	const top = (rows: Row[]) => rows.map((row): Row => ({ ...row, pinned: true }));
	if (content.kind === "base") {
		const items = new Map(content.groups.flatMap((group) => group.items.map((item) => [item.file.path, item] as const)));
		const pinRow = (item: Item): Row => ({ kind: "file", id: `file:${item.file.path}`, depth: 0, item });
		return [...top(held.flatMap(({ path }) => items.get(path) ?? []).map(pinRow)), ...groupRows(content.groups, toggled, pinned)];
	}
	const inOrder = (files: TAbstractFile[]) => sorted(files.filter((file) => !pinned.has(file.path)), content.sort);
	const pinRows = top(fileRows(held, inOrder, toggled, isListed));
	if (content.kind === "folder") return [...pinRows, ...fileRows(inOrder(content.folder.children), inOrder, toggled, isListed)];
	/* A pick can also be inside a picked folder, and so be listed twice. The list
	   tells rows apart by id, so the pick and all in it get ids of their own. */
	const folders = content.files.filter(isFolder);
	const copyOf = ({ path }: TAbstractFile) => (folders.some((folder) => path.startsWith(`${folder.path}/`)) ? `\n${path}` : "");
	return [...pinRows, ...fileRows(inOrder(content.files), inOrder, toggled, isListed, copyOf)];
}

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
	return new Set(rows.flatMap((row) => (row.kind === "file" ? [] : row.id)));
}

/* As the File Explorer has it: folders first, always from A to Z, then files. */
function sorted(files: TAbstractFile[], by: SortBy = "alphabetical"): TAbstractFile[] {
	const folders = files.filter(isFolder).sort((a, b) => byName.compare(a.name, b.name));
	return [...folders, ...files.filter(isFile).sort(SORTS[by])];
}

function fileRows(
	top: TAbstractFile[],
	/* What to show of a folder's files, and in which order. */
	inOrder: (files: TAbstractFile[]) => TAbstractFile[],
	toggled: Toggled,
	isListed: (file: TFile) => boolean,
	/* What to add to the ids of a top-level file, and of all in it. */
	copyOf: (file: TAbstractFile) => string = () => "",
): Row[] {
	const rows: Row[] = [];
	const walk = (files: TAbstractFile[], depth: number, copy?: string) => {
		for (const file of files) {
			const suffix = copy ?? copyOf(file);
			if (isFolder(file)) {
				const id = folderId(file.path) + suffix;
				const open = toggled.has(id);
				rows.push({ kind: "folder", id, depth, open, folder: file });
				if (open) walk(inOrder(file.children), depth + 1, suffix);
			} else if (isFile(file) && isListed(file)) {
				rows.push({ kind: "file", id: `file:${file.path}${suffix}`, depth, item: { file, title: file.basename, detail: "" } });
			}
		}
	};
	walk(top, 0);
	return rows;
}

function groupRows(groups: Group[], toggled: Toggled, pinned: ReadonlySet<string>): Row[] {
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
			const open = !toggled.has(id);
			rows.push({ kind: "heading", id, depth: 0, open, label });
			if (!open) continue;
		}
		const depth = label === null ? 0 : 1;
		for (const item of items) rows.push({ kind: "file", id: `file:${key}:${item.file.path}`, depth, item });
	}
	return rows;
}
