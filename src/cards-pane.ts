/* The pane beside a space's list: the notes of the folder or group opened there, as
   cards. Where there is no room for both, it takes the place of the list. */
import { Component, setIcon } from "obsidian";
import type { App } from "obsidian";
import { SpaceList } from "./space-list.ts";
import type { SpaceHooks } from "./space-list.ts";
import { contentOf, titleOf } from "./tree.ts";
import type { Branch, SortBy } from "./tree.ts";

export class CardsPane extends Component {
	readonly el: HTMLElement;
	readonly backEl: HTMLElement;
	readonly list: SpaceList;
	private titleEl: HTMLElement;
	private shown: string | null = null;

	/* `onLeave` goes back to the list, and is told whether the keyboard did it. */
	constructor(app: App, parentEl: HTMLElement, hooks: SpaceHooks & { onLeave(byKey: boolean): void }) {
		super();
		this.el = parentEl.createDiv("sidebar-spaces-cards");
		const headEl = this.el.createDiv("sidebar-spaces-cards-head");
		this.backEl = headEl.createEl("button", { cls: "sidebar-spaces-back clickable-icon", attr: { "aria-label": "Back" } });
		setIcon(this.backEl, "lucide-chevron-left");
		/* A key pressed on a button is a click with no count. */
		this.backEl.addEventListener("click", ({ detail }) => hooks.onLeave(detail === 0));
		this.titleEl = headEl.createDiv("sidebar-spaces-cards-title");
		this.list = this.addChild(new SpaceList(app, this.el, undefined, hooks, "cards"));
		this.register(() => this.el.remove());
	}

	show(row: Branch, sort: SortBy): void {
		/* Another folder starts at its top; the same one only changes. */
		if (row.id !== this.shown) this.list.clear();
		this.shown = row.id;
		this.titleEl.setText(titleOf(row));
		this.list.setContent(contentOf(row, sort));
	}
}
