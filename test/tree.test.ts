import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRows, folderId, headingId } from "../src/tree.ts";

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
