import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCards, buildRows, contentOf, folderId, headingId, openedRow, toggledFor } from "../src/tree.ts";
import type { Content, SortBy } from "../src/tree.ts";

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
const sort = "alphabetical";

test("a folder shows its subfolders first, empty ones too, in natural order", () => {
	const { root } = vault("b.md", "a.md", "Week 10/", "Week 2/n.md");
	assert.deepEqual(show(buildRows({ kind: "folder", folder: root, sort }, new Set(), all)), ["Week 2", "Week 10", "a", "b"]);
});

test("open folders show what is in them, at any depth", () => {
	const { at } = vault("A/B/C/x.md", "A/y.md");
	const open = new Set([folderId("A/B"), folderId("A/B/C")]);
	assert.deepEqual(show(buildRows({ kind: "folder", folder: at.get("A"), sort }, open, all)), ["B", " C", "  x", "y"]);
});

test("files Obsidian does not list are left out of a folder", () => {
	const { root } = vault("a.md", "LICENSE");
	assert.deepEqual(show(buildRows({ kind: "folder", folder: root, sort }, new Set(), (f) => f.name !== "LICENSE")), ["a"]);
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
	assert.deepEqual(show(buildRows({ kind: "handpick", files, sort }, new Set(), all)), ["A", "y", "z"]);
	assert.deepEqual(show(buildRows({ kind: "handpick", files, sort }, new Set([folderId("A")]), all)), ["A", " x", "y", "z"]);
});

test("a pick inside another picked folder is listed twice, and folds on its own", () => {
	const { at } = vault("A/B/x.md");
	const files = [at.get("A"), at.get("A/B"), at.get("A/B/x.md")];
	const rows = (open: string[]) => buildRows({ kind: "handpick", files, sort }, new Set(open), all);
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

test("all folds open and shut at once: nested folders, picks listed twice, and groups", () => {
	const { root, at } = vault("A/B/x.md", "C/", "y.md");
	const item = (title: string): any => ({ file: { path: title }, title, detail: "" });
	const after = (content: Content, open: boolean) => show(buildRows(content, toggledFor(content, open), all));
	const folder: Content = { kind: "folder", folder: root, sort };
	assert.deepEqual(after(folder, true), ["A", " B", "  x", "C", "y"]);
	assert.deepEqual(after(folder, false), ["A", "C", "y"]);
	const picks: Content = { kind: "handpick", files: [at.get("A"), at.get("A/B")], sort };
	assert.deepEqual(after(picks, true), ["A", " B", "  x", "B", " x"]);
	assert.deepEqual(after(picks, false), ["A", "B"]);
	const base: Content = { kind: "base", groups: [{ label: "One", items: [item("x")] }, { label: "One", items: [item("y")] }] };
	assert.deepEqual(after(base, true), ["One", " x", "One", " y"]);
	assert.deepEqual(after(base, false), ["One", "One"]);
});

test("pins go first in their own order, only once, and only while the space holds them", () => {
	const { root, at } = vault("A/x.md", "b.md", "c.md", "Other/z.md");
	const pins = ["c.md", "A/x.md", "Other/z.md"].map((path) => at.get(path));
	const rows = (content: Content, toggled = new Set<string>()) => buildRows(content, toggled, all, pins);
	assert.deepEqual(show(rows({ kind: "folder", folder: root, sort }, new Set([folderId("A")]))), ["c", "x", "z", "A", "Other", "b"]);
	assert.deepEqual(show(rows({ kind: "folder", folder: at.get("A"), sort })), ["x"]);
	assert.deepEqual(show(rows({ kind: "handpick", files: [at.get("A"), at.get("b.md"), at.get("c.md")], sort })), ["c", "x", "A", "b"]);
	const item = (path: string): any => ({ file: at.get(path), title: path, detail: "1" });
	const groups = [{ label: "One", items: [item("c.md")] }, { label: "Two", items: [item("c.md"), item("b.md")] }];
	const base = rows({ kind: "base", groups });
	assert.deepEqual(show(base), ["c.md", "Two", " b.md"]);
	assert.equal((base[0] as any).item.detail, "1");
	assert.deepEqual(base.map((row: any) => !!row.pinned), [true, false, false]);
});

test("a pinned folder brings what is in it, but not what has a pin of its own", () => {
	const { root, at } = vault("A/B/x.md", "A/B/y.md", "A/z.md", "c.md");
	const open = new Set([folderId("A"), folderId("A/B")]);
	const rows = (content: Content, ...pins: string[]) => buildRows(content, open, all, pins.map((path) => at.get(path)));
	const folder: Content = { kind: "folder", folder: root, sort };
	const some = rows(folder, "A/B", "A/B/x.md");
	assert.deepEqual(show(some), ["B", " y", "x", "A", " z", "c"]);
	assert.deepEqual(some.map((row) => !!row.pinned), [true, true, true, false, false, false]);
	assert.deepEqual(show(rows(folder, "A", "A/B")), ["A", " z", "B", " x", " y", "c"]);
	const twice = rows({ kind: "handpick", files: [at.get("A"), at.get("A/B"), at.get("A/B/x.md")], sort }, "A/B");
	assert.deepEqual(show(twice), ["B", " x", " y", "A", " z", "x"]);
	assert.equal(new Set(twice.map((row) => row.id)).size, twice.length);
});

test("beside cards, the list keeps its folders and top notes, and only subfolders unfold", () => {
	const { root, at } = vault("A/B/x.md", "A/y.md", "C/z.md", "n.md");
	const rows = (open: string[], ...pins: string[]) => buildRows({ kind: "folder", folder: root, sort }, new Set(open), all, pins.map((path) => at.get(path)), "folders");
	assert.deepEqual(show(rows([])), ["A", "C", "n"]);
	assert.deepEqual(show(rows([folderId("A")])), ["A", " B", "C", "n"]);
	assert.deepEqual(rows([folderId("A")]).map((row: any) => row.open), [true, null, null, undefined]);
	assert.deepEqual(show(rows([folderId("A")], "A/y.md", "C")), ["y", "C", "A", " B", "n"]);
	const item = (title: string): any => ({ file: { path: title }, title, detail: "" });
	const base = (groups: any[]) => buildRows({ kind: "base", groups }, new Set(), all, [], "folders");
	assert.deepEqual(show(base([{ label: "One", items: [item("x")] }, { label: "Two", items: [item("y")] }])), ["One", "Two"]);
	assert.deepEqual(show(base([{ label: null, items: [item("x")] }])), ["x"]);
});

test("a folder opens as every note in it, the newest first, under their dates", () => {
	const { root, at } = vault("A/B/C/deep.md", "A/B/in-b.md", "A/a.md", "A/z.md", "A/LICENSE", "n.md");
	const now = new Date(2027, 2, 15, 12).getTime();
	const day = (ago: number) => new Date(2027, 2, 15 - ago, 9).getTime();
	const ages: Record<string, number> = { "A/B/C/deep.md": 0, "A/a.md": 0, "A/B/in-b.md": 3, "A/z.md": 400 };
	for (const [path, ago] of Object.entries(ages)) at.get(path).stat = { mtime: day(ago), ctime: day(ago + 1) };
	const row = buildRows({ kind: "folder", folder: root, sort }, new Set(), all, [], "folders")[0];
	const build = (sort: SortBy) => buildCards(contentOf(row as any, sort), (f) => f.name !== "LICENSE", [], now);
	assert.deepEqual(show(build("byModifiedTime")), ["Today", "a", "deep", "Previous 7 days", "in-b", "2026", "z"]);
	assert.deepEqual(show(build("byModifiedTimeReverse")), ["2026", "z", "Previous 7 days", "in-b", "Today", "a", "deep"]);
	assert.deepEqual(show(build("byCreatedTime")).slice(0, 2), ["Yesterday", "a"]);
	assert.deepEqual(show(build("alphabetical")), ["a", "deep", "in-b", "z"]);
	/* A note in a subfolder says in which. */
	assert.deepEqual(build("alphabetical").map((card: any) => card.item.detail), ["", "C", "B", ""]);
});

test("a space of nothing but notes has its pins first, in their own order, and above the dates", () => {
	const { root, at } = vault("a.md", "b.md", "c.md", "gone.md");
	const now = new Date(2027, 2, 15, 12).getTime();
	for (const [path, ago] of [["a.md", 0], ["b.md", 1], ["c.md", 3]] as const) at.get(path).stat = { mtime: now - ago * 864e5, ctime: 0 };
	root.children.pop();
	const pins = ["c.md", "a.md", "gone.md"].map((path) => at.get(path));
	const rows = buildCards({ kind: "folder", folder: root, sort: "byModifiedTime" }, all, pins, now);
	assert.deepEqual(show(rows), ["c", "a", "Yesterday", "b"]);
	assert.deepEqual(rows.map((row) => !!row.pinned), [true, true, false, false]);
	const items = ["a.md", "b.md"].map((path) => ({ file: at.get(path), title: path, detail: "x" }));
	assert.deepEqual(show(buildCards({ kind: "base", groups: [{ label: null, items }] }, all, pins, now)), ["a.md", "b.md"]);
});

test("a group opens as its own notes, in the order of the base", () => {
	const item = (title: string): any => ({ file: { path: title }, title, detail: "" });
	const groups = [{ label: "Other", items: [item("x")] }, { label: "Other", items: [item("z"), item("a")] }];
	const rows = buildRows({ kind: "base", groups }, new Set(), all, [], "folders");
	assert.deepEqual(rows.map((row) => show(buildCards(contentOf(row as any, "byModifiedTime"), all))), [["x"], ["z", "a"]]);
});

test("what is open beside the list is what was chosen, folded away or not, else the first", () => {
	const opened = (root: any, chosen: string | null, ...open: string[]) => {
		const build = (toggled: any) => buildRows({ kind: "folder", folder: root, sort }, toggled, all, [], "folders");
		return openedRow(build(new Set(open.map(folderId))), chosen, () => build({ has: () => true }))?.id;
	};
	const { root } = vault("A/", "B/C/x.md", "n.md");
	assert.equal(opened(root, null), folderId("A"));
	assert.equal(opened(root, folderId("gone")), folderId("A"));
	assert.equal(opened(root, folderId("B/C"), "B"), folderId("B/C"));
	assert.equal(opened(root, folderId("B/C")), folderId("B/C"));
	assert.equal(opened(vault("n.md").root, null), undefined);
});
