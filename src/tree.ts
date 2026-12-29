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

/* The File Explorer's own ways to sort, under its own names. */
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

export type Row =
	| { kind: "heading"; id: string; depth: 0; open: boolean; label: string }
	| { kind: "folder"; id: string; depth: number; open: boolean; folder: TFolder }
	| { kind: "file"; id: string; depth: number; item: Item };

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const headingId = (label: string) => `heading:${label}`;
export const folderId = (path: string) => `folder:${path}`;

const isFolder = (file: TAbstractFile): file is TFolder => "children" in file;
const isFile = (file: TAbstractFile): file is TFile => !isFolder(file);

/* `toggled` holds the ids that are not in their resting state: headings rest
   open, folders rest closed. */
export function buildRows(content: Content, toggled: ReadonlySet<string>, isListed: (file: TFile) => boolean): Row[] {
	if (content.kind === "base") return groupRows(content.groups, toggled);
	const { sort } = content;
	if (content.kind === "folder") return fileRows(content.folder.children, sort, toggled, isListed);
	/* A pick can also be inside a picked folder, and so be listed twice. The list
	   tells rows apart by id, so the pick and all in it get ids of their own. */
	const folders = content.files.filter(isFolder);
	const copyOf = ({ path }: TAbstractFile) => (folders.some((folder) => path.startsWith(`${folder.path}/`)) ? `\n${path}` : "");
	return fileRows(content.files, sort, toggled, isListed, copyOf);
}

/* As the File Explorer has it: folders first, always from A to Z, then files. */
function sorted(files: TAbstractFile[], by: SortBy = "alphabetical"): TAbstractFile[] {
	const folders = files.filter(isFolder).sort((a, b) => byName.compare(a.name, b.name));
	return [...folders, ...files.filter(isFile).sort(SORTS[by])];
}

function fileRows(
	top: TAbstractFile[],
	sort: SortBy | undefined,
	toggled: ReadonlySet<string>,
	isListed: (file: TFile) => boolean,
	/* What to add to the ids of a top-level file, and of all in it. */
	copyOf: (file: TAbstractFile) => string = () => "",
): Row[] {
	const rows: Row[] = [];
	const walk = (files: TAbstractFile[], depth: number, copy?: string) => {
		for (const file of sorted(files, sort)) {
			const suffix = copy ?? copyOf(file);
			if (isFolder(file)) {
				const id = folderId(file.path) + suffix;
				const open = toggled.has(id);
				rows.push({ kind: "folder", id, depth, open, folder: file });
				if (open) walk(file.children, depth + 1, suffix);
			} else if (isFile(file) && isListed(file)) {
				rows.push({ kind: "file", id: `file:${file.path}${suffix}`, depth, item: { file, title: file.basename, detail: "" } });
			}
		}
	};
	walk(top, 0);
	return rows;
}

function groupRows(groups: Group[], toggled: ReadonlySet<string>): Row[] {
	const rows: Row[] = [];
	const seen = new Map<string | null, number>();
	for (const { label, items } of groups) {
		/* Two groups can read the same, such as [[A|X]] and [[X]]. The list tells
		   rows apart by id, so every one after the first is numbered. */
		const nth = (seen.get(label) ?? 0) + 1;
		seen.set(label, nth);
		const key = `${label ?? ""}${nth > 1 ? `\n${nth}` : ""}`;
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
