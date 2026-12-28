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
   question: the notes that answer it, in the base's own order and groups. */
export type Content = { kind: "folder"; folder: TFolder } | { kind: "base"; groups: Group[] };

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
	return content.kind === "folder" ? folderRows(content.folder, toggled, isListed) : groupRows(content.groups, toggled);
}

function folderRows(top: TFolder, toggled: ReadonlySet<string>, isListed: (file: TFile) => boolean): Row[] {
	const rows: Row[] = [];
	const walk = (parent: TFolder, depth: number) => {
		const children = [...parent.children].sort((a, b) => byName.compare(a.name, b.name));
		for (const folder of children.filter(isFolder)) {
			const id = folderId(folder.path);
			const open = toggled.has(id);
			rows.push({ kind: "folder", id, depth, open, folder });
			if (open) walk(folder, depth + 1);
		}
		for (const file of children.filter(isFile)) {
			if (isListed(file)) rows.push({ kind: "file", id: `file:${file.path}`, depth, item: { file, title: file.basename, detail: "" } });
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
