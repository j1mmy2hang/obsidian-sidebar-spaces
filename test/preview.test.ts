import assert from "node:assert/strict";
import { test } from "node:test";
import { dateOf, hasProse, periodOf, previewOf } from "../src/preview.ts";

/* As Obsidian's cache has it: parts of the text, each of one type. */
function note(...parts: [type: string, text: string][]) {
	let text = "";
	const sections = parts.map(([type, part]) => {
		const start = text.length;
		text += `${part}\n\n`;
		return { type, position: { start: { offset: start }, end: { offset: start + part.length } } as any };
	});
	return previewOf(text, sections);
}
const line = (text: string, type = "paragraph") => note([type, text]);

test("a preview is the words of a note, without its properties, headings, code and tables", () => {
	assert.equal(note(["yaml", "---\na: 1\n---"], ["heading", "# Title"], ["paragraph", "First."], ["code", "```\nx\n```"], ["table", "|a|"], ["list", "- one\n- two"]), "First. one two");
	assert.equal(note(["heading", "# Title"]), "");
	assert.equal(previewOf("text that is not indexed yet"), "");
});

test("marks are left out, and words stay whole", () => {
	assert.equal(line("**Bold**, *italic*, _too_, ~~gone~~, ==lit== and `code`"), "Bold, italic, too, gone, lit and code");
	assert.equal(line("snake_case_name and 2 * 3 * 4 and \\*stars\\*"), "snake_case_name and 2 * 3 * 4 and *stars*");
	assert.equal(line("See [[Note]], [[Folder/Note|this]] and [that](https://a.b/c)."), "See Note, this and that.");
	assert.equal(line("![[image.png]] After ![alt](a.png) it[^1] %%hidden%% <b>bold</b> ^block-1"), "After it bold");
	assert.equal(line("> [!note]- Mind this\n> and that", "callout"), "Mind this and that");
	assert.equal(line("- [ ] to do\n  - [x] done\n1. first", "list"), "to do done first");
});

test("a preview stays short, however long the note", () => {
	const started = performance.now();
	assert.ok(note(["list", "- **word** [[a|b]] *c*\n".repeat(50000)]).length <= 400);
	assert.ok(performance.now() - started < 200);
});

test("a date is as fine as it is near", () => {
	const now = new Date(2027, 2, 15, 9, 0).getTime();
	const at = (...day: [number, number, number, number?]) => dateOf(new Date(...day).getTime(), now);
	assert.match(at(2027, 2, 15, 0), /12|0/);
	assert.equal(at(2027, 2, 14, 23), "Yesterday");
	assert.equal(at(2027, 2, 13), new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date(2027, 2, 13)));
	assert.match(at(2027, 2, 8), /2027/);
	assert.match(at(2026, 0, 8), /2026/);
});

test("a date goes under a heading, and then needs no more than its time", () => {
	const now = new Date(2027, 2, 15, 9, 0).getTime();
	const ago = (days: number) => new Date(2027, 2, 15 - days, 8, 0).getTime();
	const month = new Intl.DateTimeFormat(undefined, { month: "long" }).format(ago(40));
	assert.deepEqual([-1, 0, 1, 2, 6, 7, 29, 30, 40, 400].map((days) => periodOf(ago(days), now)), ["Today", "Today", "Yesterday", "Previous 7 days", "Previous 7 days", "Previous 30 days", "Previous 30 days", new Intl.DateTimeFormat(undefined, { month: "long" }).format(ago(30)), month, "2026"]);
	assert.equal(dateOf(ago(1), now), "Yesterday");
	assert.match(dateOf(ago(1), now, true), /8/);
});

test("whether a note has words is known without its text", () => {
	const at = (start: number, end: number, type = "paragraph"): any => ({ type, position: { start: { offset: start }, end: { offset: end } } });
	assert.equal(hasProse(), false);
	assert.equal(hasProse([at(0, 9, "yaml"), at(10, 20, "heading")]), false);
	assert.equal(hasProse([at(0, 9, "yaml"), at(10, 20)]), true);
	assert.equal(hasProse([at(10, 20)], [at(10, 20)]), false);
	assert.equal(hasProse([at(10, 31)], [at(10, 20), at(21, 31)]), false);
	assert.equal(hasProse([at(10, 40)], [at(10, 20)]), true);
});
