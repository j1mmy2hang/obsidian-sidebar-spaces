/* Picking the style of a space: a button at the end of its name bar, and the
   panel it opens. The window itself is the preview. */
import { Component, setIcon } from "obsidian";
import { canBeGlass } from "./internals.ts";
import type SidebarSpacesPlugin from "./main.ts";
import type { Space } from "./main.ts";
import { colorOf, FIRST_STYLE } from "./style.ts";
import type { SpaceStyle } from "./style.ts";

const DOT_GAP_PX = 12;
const DOT_PX = 1.5;
/* How much a dot under the knob grows, and how far around it that reaches. */
const SWELL_PX = 3;
const SWELL_REACH_PX = 30;

export class StylePicker extends Component {
	private buttonEl: HTMLElement;
	private foldEl: HTMLElement;
	private fieldEl: HTMLElement;
	private canvas: HTMLCanvasElement;
	private sliders: [keyof SpaceStyle, HTMLInputElement][] = [];
	/* What the panel shows. The space gets it when a drag ends, in one save. */
	private picked: SpaceStyle | undefined;

	constructor(
		private plugin: SidebarSpacesPlugin,
		private rowEl: HTMLElement,
		private space: Space,
		private update: (change: { style: SpaceStyle | undefined }) => unknown,
	) {
		super();
		this.picked = space.style;
		const clearEl = rowEl.createEl("button", { cls: "sidebar-spaces-style-clear clickable-icon", attr: { "aria-label": "Remove style" } });
		setIcon(clearEl, "lucide-x");
		clearEl.addEventListener("click", () => {
			this.set(undefined);
			this.keep();
		});
		this.buttonEl = rowEl.createEl("button", { cls: "sidebar-spaces-style-button", attr: { "aria-label": "Style", "aria-expanded": "false" } });
		setIcon(this.buttonEl, "lucide-palette");
		this.buttonEl.createDiv("sidebar-spaces-style-dot");
		this.buttonEl.addEventListener("click", () => this.toggle());

		this.foldEl = createDiv("sidebar-spaces-fold is-folded");
		rowEl.after(this.foldEl);
		const panelEl = this.foldEl.createDiv("sidebar-spaces-style");
		this.fieldEl = panelEl.createDiv({ cls: "sidebar-spaces-field", attr: { role: "slider", tabindex: "0", "aria-label": "Color", "aria-valuemin": "0", "aria-valuemax": "360" } });
		this.canvas = this.fieldEl.createEl("canvas");
		this.fieldEl.createDiv("sidebar-spaces-knob");
		const slidersEl = panelEl.createDiv("sidebar-spaces-sliders");
		const slider = (key: "tint" | "translucency" | "grain", name: string) => {
			const labelEl = slidersEl.createEl("label", { cls: `sidebar-spaces-slider mod-${key}` });
			labelEl.createSpan({ text: name });
			const inputEl = labelEl.createDiv("sidebar-spaces-slider-track").createEl("input", { type: "range", attr: { min: "0", max: "100" } });
			inputEl.addEventListener("input", () => this.set({ ...this.style, [key]: inputEl.valueAsNumber }));
			inputEl.addEventListener("change", () => this.keep());
			this.sliders.push([key, inputEl]);
		};
		slider("tint", "Tint");
		if (canBeGlass(plugin.app)) slider("translucency", "Translucency");
		slider("grain", "Grain");
	}

	onload(): void {
		const { fieldEl } = this;
		const pick = (evt: PointerEvent) => {
			const { left, top, width, height } = fieldEl.getBoundingClientRect();
			this.pick(((evt.clientX - left) / width) * 360, (1 - (evt.clientY - top) / height) * 100);
		};
		this.registerDomEvent(fieldEl, "pointerdown", (evt) => {
			if (evt.button) return;
			fieldEl.setPointerCapture(evt.pointerId);
			pick(evt);
		});
		this.registerDomEvent(fieldEl, "pointermove", (evt) => {
			if (fieldEl.hasPointerCapture(evt.pointerId)) pick(evt);
		});
		this.registerDomEvent(fieldEl, "lostpointercapture", () => this.keep());
		this.registerDomEvent(fieldEl, "keydown", (evt) => {
			const { hue, vivid } = this.style;
			const by = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[evt.key];
			if (!by) return;
			evt.preventDefault();
			this.pick(hue + by[0], vivid + by[1]);
			this.keep();
		});
		const resizer = new ResizeObserver(() => this.draw());
		resizer.observe(fieldEl);
		this.register(() => resizer.disconnect());
		this.show();
	}

	onunload(): void {
		this.plugin.preview(null);
	}

	/* Until one is picked, the panel shows where it would start. */
	private get style(): SpaceStyle {
		return this.picked ?? FIRST_STYLE;
	}

	private pick(hue: number, vivid: number): void {
		this.set({ ...this.style, hue: Math.round(Math.clamp(hue, 0, 360)), vivid: Math.round(Math.clamp(vivid, 0, 100)) });
	}

	private set(style: SpaceStyle | undefined): void {
		this.picked = style;
		this.show();
		this.preview();
	}

	private keep(): void {
		void this.update({ style: this.picked });
	}

	private preview(): void {
		this.plugin.preview(this.isOpen ? { ...this.space, style: this.picked } : null);
	}

	private get isOpen(): boolean {
		return !this.foldEl.hasClass("is-folded");
	}

	/* While open, the window wears this style, whichever space is in sight, and
	   nothing dims it. */
	private toggle(): void {
		const open = !this.isOpen;
		this.foldEl.toggleClass("is-folded", !open);
		this.buttonEl.setAttr("aria-expanded", open);
		this.rowEl.closest(".modal-container")?.toggleClass("is-styling", open);
		this.preview();
		this.draw();
	}

	private show(): void {
		const { style } = this;
		const { hue, vivid } = style;
		for (const el of [this.rowEl, this.foldEl]) {
			el.toggleClass("has-style", !!this.picked);
			el.setCssProps({ "--sidebar-spaces-picked": colorOf(style) });
		}
		this.fieldEl.setCssProps({ "--x": `${hue / 3.6}%`, "--y": `${100 - vivid}%` });
		this.fieldEl.setAttrs({ "aria-valuenow": hue, "aria-valuetext": `Hue ${hue}°, ${vivid}% vivid` });
		for (const [key, inputEl] of this.sliders) {
			inputEl.value = String(style[key]);
			inputEl.setAttr("aria-valuetext", `${style[key]}%`);
		}
		this.draw();
	}

	/* Every dot has the color it stands for, and those by the knob swell. */
	private draw(): void {
		const { canvas, fieldEl, style } = this;
		const { clientWidth: width, clientHeight: height } = fieldEl;
		const ctx = canvas.getContext("2d", { colorSpace: "display-p3" });
		if (!width || !height || !ctx) return;
		const scale = fieldEl.win.devicePixelRatio;
		canvas.width = width * scale;
		canvas.height = height * scale;
		ctx.scale(scale, scale);
		const columns = Math.floor(width / DOT_GAP_PX);
		const rows = Math.floor(height / DOT_GAP_PX);
		const knob = { x: (style.hue / 360) * width, y: (1 - style.vivid / 100) * height };
		for (let column = 0; column < columns; column++) {
			for (let row = 0; row < rows; row++) {
				const x = ((column + 0.5) / columns) * width;
				const y = ((row + 0.5) / rows) * height;
				const near = Math.exp(-((Math.hypot(x - knob.x, y - knob.y) / SWELL_REACH_PX) ** 2));
				ctx.fillStyle = colorOf({ hue: (x / width) * 360, vivid: (1 - y / height) * 100 });
				ctx.beginPath();
				ctx.arc(x, y, DOT_PX + SWELL_PX * near, 0, 2 * Math.PI);
				ctx.fill();
			}
		}
	}
}
