import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRows, folderId, headingId } from "../src/tree.ts";
import type { SortBy } from "../src/tree.ts";

/* Paths ending in "/" are folders. */
function vault(...paths: string[]) {
	const root: any = { path: "/", name: "", children: [] };
	const at = new Map<string, any>([["", root]]);
	const add = (path: string, folder: boolean): any => {
		if (at.has(path)) return at.get(path);
		const cut = path.lastIndexOf("/");
		const name = path.slice(cut + 1);
		const file: any = { path, name, basename: name.replace(/\.\w+$/, ""), ...(folder ? { children: [] } : {}) };
		add(cut < 0 ? "" : path.slice(0, cut), true).children.push(file);
		at.set(path, file);
		return file;
	};
	for (const path of paths) add(path.replace(/\/$/, ""), path.endsWith("/"));
	return { root, at };
}

const show = (rows: any[]) => rows.map((r) => " ".repeat(r.depth) + (r.label ?? r.folder?.name ?? r.item.title));
const all = () => true;

test("a folder shows its subfolders first, empty ones too, in natural order", () => {
	const { root } = vault("b.md", "a.md", "Week 10/", "Week 2/n.md");
	assert.deepEqual(show(buildRows({ kind: "folder", folder: root }, new Set(), all)), ["Week 2", "Week 10", "a", "b"]);
});

test("open folders show what is in them, at any depth", () => {
	const { at } = vault("A/B/C/x.md", "A/y.md");
	const open = new Set([folderId("A/B"), folderId("A/B/C")]);
	assert.deepEqual(show(buildRows({ kind: "folder", folder: at.get("A") }, open, all)), ["B", " C", "  x", "y"]);
});

test("files Obsidian does not list are left out of a folder", () => {
	const { root } = vault("a.md", "LICENSE");
	assert.deepEqual(show(buildRows({ kind: "folder", folder: root }, new Set(), (f) => f.name !== "LICENSE")), ["a"]);
});

test("a base keeps its own order and groups, and groups fold", () => {
	const item = (title: string): any => ({ file: { path: title }, title, detail: "" });
	const flat = [{ label: null, items: [item("z"), item("a")] }];
	assert.deepEqual(show(buildRows({ kind: "base", groups: flat }, new Set(), all)), ["z", "a"]);
	const groups = [
		{ label: "One: 1", items: [item("x")] },
		{ label: "Two", items: [item("y")] },
	];
	assert.deepEqual(show(buildRows({ kind: "base", groups }, new Set([headingId("Two")]), all)), ["One: 1", " x", "Two"]);
});

test("groups that read the same stay apart, and fold on their own", () => {
	const item = (title: string): any => ({ file: { path: title }, title, detail: "" });
	const groups = [
		{ label: "Other", items: [item("x")] },
		{ label: "Other", items: [item("x"), item("y")] },
	];
	const rows = buildRows({ kind: "base", groups }, new Set(), all);
	assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
	assert.equal(rows[0].id, headingId("Other"));
	assert.deepEqual(show(buildRows({ kind: "base", groups }, new Set([rows[2].id]), all)), ["Other", " x", "Other"]);
});

test("a handpicked space shows only the picks, folders first, and folders open", () => {
	const { at } = vault("A/x.md", "B/z.md", "B/y.md", "other.md");
	const files = [at.get("B/z.md"), at.get("B/y.md"), at.get("A")];
	assert.deepEqual(show(buildRows({ kind: "handpick", files }, new Set(), all)), ["A", "y", "z"]);
	assert.deepEqual(show(buildRows({ kind: "handpick", files }, new Set([folderId("A")]), all)), ["A", " x", "y", "z"]);
});

test("a pick inside another picked folder is listed twice, and folds on its own", () => {
	const { at } = vault("A/B/x.md");
	const files = [at.get("A"), at.get("A/B"), at.get("A/B/x.md")];
	const rows = (open: string[]) => buildRows({ kind: "handpick", files }, new Set(open), all);
	const copy = rows([])[1].id;
	const both = rows([folderId("A"), folderId("A/B"), copy]);
	assert.deepEqual(show(both), ["A", " B", "  x", "B", " x", "x"]);
	assert.equal(new Set(both.map((row) => row.id)).size, both.length);
	assert.deepEqual(show(rows([folderId("A"), copy])), ["A", " B", "B", " x", "x"]);
});

test("the File Explorer's sorts, at every depth; folders stay first, from A to Z", () => {
	const { root, at } = vault("B/", "A/old.md", "A/new.md", "a.md", "b.md", "c.md");
	const times: Record<string, [number, number]> = { "a.md": [1, 3], "b.md": [3, 1], "c.md": [2, 2], "A/old.md": [1, 9], "A/new.md": [2, 8] };
	for (const [path, [mtime, ctime]] of Object.entries(times)) at.get(path).stat = { mtime, ctime };
	const open = new Set([folderId("A")]);
	const by = (sort: SortBy) => show(buildRows({ kind: "folder", folder: root, sort }, open, all));
	assert.deepEqual(by("alphabetical"), ["A", " new", " old", "B", "a", "b", "c"]);
	assert.deepEqual(by("alphabeticalReverse"), ["A", " old", " new", "B", "c", "b", "a"]);
	assert.deepEqual(by("byModifiedTime"), ["A", " new", " old", "B", "b", "c", "a"]);
	assert.deepEqual(by("byModifiedTimeReverse"), ["A", " old", " new", "B", "a", "c", "b"]);
	assert.deepEqual(by("byCreatedTime"), ["A", " old", " new", "B", "a", "c", "b"]);
	assert.deepEqual(by("byCreatedTimeReverse"), ["A", " new", " old", "B", "b", "c", "a"]);
	assert.deepEqual(show(buildRows({ kind: "handpick", files: root.children, sort: "byCreatedTime" }, open, all)), by("byCreatedTime"));
});
