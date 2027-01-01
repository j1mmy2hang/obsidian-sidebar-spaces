/* Picking the style of a space: a button at the end of its name bar, and the
   panel it opens. The window itself is the preview. */
import { Component, setIcon } from "obsidian";
import { canBeGlass } from "./internals.ts";
import type SidebarSpacesPlugin from "./main.ts";
import { colorOf, FIRST_STYLE, FLEXOKI, huesOf } from "./style.ts";
import type { SpaceStyle } from "./style.ts";

const DOT_GAP_PX = 11;
const DOT_PX = 1.5;
/* How much a dot by a knob grows, and how far around it that reaches. */
const SWELL_PX = 2.6;
const SWELL_REACH_PX = 26;
/* The radius of the wheel, as a part of its box; the rest is for a knob on the rim. */
const RIM = 0.44;

/* The dial of the grain, as in Arc: a ring of dots, from none at the top clockwise
   all the way around. */
const DIAL_DOTS = 20;

const turn = (angle: number) => ((angle % 360) + 360) % 360;

/* On the wheel and the dial, places are counted from the middle, in widths of the
   whole, and angles in degrees clockwise from the top. */
interface Place {
	x: number;
	y: number;
}

const angleOf = ({ x, y }: Place) => (Math.atan2(x, -y) * 180) / Math.PI;

function placeOf(evt: PointerEvent, el: HTMLElement): Place {
	const { left, top, width } = el.getBoundingClientRect();
	return { x: (evt.clientX - left) / width - 0.5, y: (evt.clientY - top) / width - 0.5 };
}

export class StylePicker extends Component {
	private buttonEl: HTMLElement;
	private foldEl: HTMLElement;
	private wheelEl: HTMLElement;
	private canvas: HTMLCanvasElement;
	private knobs: HTMLElement[];
	private notesEl: HTMLButtonElement;
	private fewerEl: HTMLButtonElement;
	private moreEl: HTMLButtonElement;
	private swatches: HTMLElement[];
	private sliders: ["tint" | "translucency", HTMLInputElement][] = [];
	private dialEl: HTMLElement;
	private dialDots: HTMLElement[];

	constructor(
		private plugin: SidebarSpacesPlugin,
		private rowEl: HTMLElement,
		/* What the panel shows. The space gets it when a drag ends, in one save. */
		private picked: SpaceStyle | undefined,
		private update: (change: { style: SpaceStyle | undefined }) => unknown,
	) {
		super();
		const clearEl = rowEl.createEl("button", { cls: "sidebar-spaces-style-clear clickable-icon", attr: { "aria-label": "Remove style" } });
		setIcon(clearEl, "lucide-x");
		clearEl.addEventListener("click", () => this.set(undefined, true));
		this.buttonEl = rowEl.createEl("button", { cls: "sidebar-spaces-style-button", attr: { "aria-label": "Style", "aria-expanded": "false" } });
		setIcon(this.buttonEl, "lucide-palette");
		this.buttonEl.createDiv("sidebar-spaces-style-dot");
		this.buttonEl.addEventListener("click", () => this.toggle());

		this.foldEl = createDiv("sidebar-spaces-fold is-folded");
		rowEl.after(this.foldEl);
		const panelEl = this.foldEl.createDiv("sidebar-spaces-style");

		const fieldEl = panelEl.createDiv("sidebar-spaces-field");
		this.wheelEl = fieldEl.createDiv({ cls: "sidebar-spaces-wheel", attr: { role: "slider", tabindex: "0", "aria-label": "Color", "aria-valuemin": "0", "aria-valuemax": "360" } });
		this.canvas = this.wheelEl.createEl("canvas");
		/* The main one first, so that the others, which are smaller, lie on top. */
		this.knobs = [0, 1, 2].map(() => this.wheelEl.createDiv("sidebar-spaces-knob"));
		const button = (cls: string, icon: string, label: string, change: () => Partial<SpaceStyle>) => {
			const el = fieldEl.createEl("button", { cls: `sidebar-spaces-corner ${cls} clickable-icon`, attr: { "aria-label": label } });
			setIcon(el, icon);
			el.addEventListener("click", () => this.change(change(), true));
			return el;
		};
		this.notesEl = button("mod-notes", "lucide-file-text", "Tint notes", () => ({ notes: this.style.notes === false }));
		this.fewerEl = button("mod-fewer", "lucide-minus", "Fewer colors", () => ({ dots: this.style.dots - 1 }));
		this.moreEl = button("mod-more", "lucide-plus", "More colors", () => ({ dots: this.style.dots + 1 }));

		const rowsEl = panelEl.createDiv("sidebar-spaces-style-rows");
		const swatchesEl = rowsEl.createDiv("sidebar-spaces-swatches");
		this.swatches = FLEXOKI.map(({ name, color, hue, vivid }) => {
			const el = swatchesEl.createEl("button", { cls: "sidebar-spaces-swatch", attr: { "aria-label": name } });
			el.setCssProps({ "--sidebar-spaces-picked": color });
			el.addEventListener("click", () => this.change({ hue, vivid }, true));
			return el;
		});
		const slidersEl = rowsEl.createDiv("sidebar-spaces-sliders");
		/* Nothing here is labeled: each shows what it does, and has its name on hover. */
		const slider = (key: "tint" | "translucency", name: string) => {
			const trackEl = slidersEl.createDiv(`sidebar-spaces-slider mod-${key}`);
			const inputEl = trackEl.createEl("input", { type: "range", attr: { min: "0", max: "100", "aria-label": name } });
			inputEl.addEventListener("input", () => this.change({ [key]: inputEl.valueAsNumber }));
			inputEl.addEventListener("change", () => this.keep());
			this.sliders.push([key, inputEl]);
		};
		slider("tint", "Tint");
		if (canBeGlass(plugin.app)) slider("translucency", "Translucency");

		this.dialEl = rowsEl.createDiv({ cls: "sidebar-spaces-dial", attr: { role: "slider", tabindex: "0", "aria-label": "Grain", "aria-valuemin": "0", "aria-valuemax": "100" } });
		this.dialEl.createDiv("sidebar-spaces-dial-face");
		this.dialDots = Array.from({ length: DIAL_DOTS }, (_, i) => {
			const el = this.dialEl.createDiv("sidebar-spaces-dial-dot");
			el.setCssProps({ "--turn": `${(i * 360) / DIAL_DOTS}deg` });
			return el;
		});
		this.dialEl.createDiv("sidebar-spaces-dial-hand");
	}

	onload(): void {
		const { wheelEl } = this;
		/* The dot being dragged, by its number, where on it the pointer took hold, and
		   whether it has moved. */
		let held = 0;
		let grip = { x: 0, y: 0 };
		let moved = false;
		const drag = (evt: PointerEvent) => {
			const pointer = placeOf(evt, wheelEl);
			const middle = { x: pointer.x - grip.x, y: pointer.y - grip.y };
			const vivid = Math.round(Math.min(1, Math.hypot(middle.x, middle.y) / RIM) * 100);
			/* In the very middle, every hue is the same gray. */
			if (vivid < 4) return this.change({ vivid });
			const hue = Math.round(angleOf(middle));
			if (!held) return this.change({ hue: turn(hue), vivid });
			/* Another dot says how far apart they are, on either side. */
			const away = turn(hue - this.style.hue + 180) - 180;
			this.change({ spread: held === 2 ? -away : away, vivid });
		};
		this.registerDomEvent(wheelEl, "pointerdown", (evt) => {
			if (evt.button) return;
			const knob = this.knobs.indexOf(evt.target as HTMLElement);
			held = Math.max(0, knob);
			moved = false;
			const pointer = placeOf(evt, wheelEl);
			const middle = knob < 0 ? pointer : this.place(huesOf(this.style)[knob]);
			grip = { x: pointer.x - middle.x, y: pointer.y - middle.y };
			wheelEl.setPointerCapture(evt.pointerId);
			if (!held) drag(evt);
		});
		this.registerDomEvent(wheelEl, "pointermove", (evt) => {
			if (!wheelEl.hasPointerCapture(evt.pointerId)) return;
			moved = true;
			drag(evt);
		});
		this.registerDomEvent(wheelEl, "lostpointercapture", () => {
			/* A click on another dot makes it the main one. */
			if (held && !moved) this.change({ hue: turn(huesOf(this.style)[held]), spread: -this.style.spread });
			this.keep();
		});
		this.registerDomEvent(wheelEl, "keydown", (evt) => {
			const { hue, vivid } = this.style;
			const by = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[evt.key];
			if (!by) return;
			evt.preventDefault();
			this.change({ hue: turn(hue + by[0]), vivid: Math.clamp(vivid + by[1], 0, 100) }, true);
		});
		this.listenToDial();
		const resizer = new ResizeObserver(() => this.draw());
		resizer.observe(wheelEl);
		this.register(() => resizer.disconnect());
		this.show();
	}

	onunload(): void {
		this.plugin.preview(null);
	}

	private listenToDial(): void {
		const { dialEl } = this;
		/* How far it is turned. Past either end the hand waits there for the pointer. */
		let turned = 0;
		let last = 0;
		const set = () => this.change({ grain: Math.round(Math.clamp(turned, 0, 360) / 3.6) });
		this.registerDomEvent(dialEl, "pointerdown", (evt) => {
			if (evt.button) return;
			dialEl.setPointerCapture(evt.pointerId);
			last = angleOf(placeOf(evt, dialEl));
			/* On the ring the hand comes to the pointer; held by itself or by the face, it is
			   turned from where it is. */
			const onRing = evt.target === dialEl;
			turned = onRing ? turn(last) : this.style.grain * 3.6;
			if (onRing) set();
		});
		this.registerDomEvent(dialEl, "pointermove", (evt) => {
			if (!dialEl.hasPointerCapture(evt.pointerId)) return;
			const angle = angleOf(placeOf(evt, dialEl));
			turned += turn(angle - last + 180) - 180;
			last = angle;
			set();
		});
		this.registerDomEvent(dialEl, "lostpointercapture", () => this.keep());
		this.registerDomEvent(dialEl, "keydown", (evt) => {
			const by = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[evt.key];
			if (!by) return;
			evt.preventDefault();
			this.change({ grain: Math.clamp(this.style.grain + by, 0, 100) }, true);
		});
	}

	/* Until one is picked, the panel shows where it would start. */
	private get style(): SpaceStyle {
		return this.picked ?? FIRST_STYLE;
	}

	private change(change: Partial<SpaceStyle>, keep = false): void {
		this.set({ ...this.style, ...change }, keep);
	}

	private set(style: SpaceStyle | undefined, keep: boolean): void {
		this.picked = style;
		this.show();
		this.preview();
		if (keep) this.keep();
	}

	private keep(): void {
		void this.update({ style: this.picked });
	}

	private preview(): void {
		this.plugin.preview(this.isOpen ? { style: this.picked } : null);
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
	}

	private show(): void {
		const { style } = this;
		const { hue, vivid, dots } = style;
		const hues = huesOf(style);
		const last = hues[hues.length - 1];
		this.rowEl.toggleClass("has-style", !!this.picked);
		for (const el of [this.rowEl, this.foldEl]) el.setCssProps({ "--sidebar-spaces-picked": colorOf(hue, vivid), "--sidebar-spaces-other": colorOf(last, vivid) });
		this.knobs.forEach((el, i) => {
			el.toggle(i < dots);
			if (i >= dots) return;
			const { x, y } = this.place(hues[i]);
			el.setCssProps({ "--x": `${50 + x * 100}%`, "--y": `${50 + y * 100}%`, "--sidebar-spaces-picked": colorOf(hues[i], vivid) });
		});
		this.notesEl.toggleClass("is-active", style.notes !== false);
		this.notesEl.setAttr("aria-pressed", style.notes !== false);
		this.fewerEl.disabled = dots <= 1;
		this.moreEl.disabled = dots >= 3;
		this.swatches.forEach((el, i) => el.toggleClass("is-selected", !!this.picked && FLEXOKI[i].hue === hue && FLEXOKI[i].vivid === vivid));
		this.wheelEl.setAttrs({ "aria-valuenow": hue, "aria-valuetext": `Hue ${hue}°, ${vivid}% vivid` });
		for (const [key, inputEl] of this.sliders) {
			const value = style[key];
			inputEl.value = String(value);
			inputEl.setAttr("aria-valuetext", `${value}%`);
			inputEl.parentElement?.setCssProps({ "--value": String(value / 100) });
		}
		const turned = style.grain * 3.6;
		this.dialEl.setAttrs({ "aria-valuenow": style.grain, "aria-valuetext": `${style.grain}%` });
		this.dialEl.setCssProps({ "--value": String(style.grain / 100), "--turn": `${turned}deg` });
		this.dialDots.forEach((el, i) => el.toggleClass("is-on", style.grain > 0 && (i * 360) / DIAL_DOTS <= turned));
		this.draw();
	}

	/* Where a hue is on the wheel: red is up, and the more vivid the farther out. */
	private place(hue: number): Place {
		const angle = (hue * Math.PI) / 180;
		const out = (this.style.vivid / 100) * RIM;
		return { x: Math.sin(angle) * out, y: -Math.cos(angle) * out };
	}

	/* Every dot has the color it stands for, and those by a knob swell. */
	private draw(): void {
		const { canvas, wheelEl, style } = this;
		const size = wheelEl.clientWidth;
		const ctx = canvas.getContext("2d", { colorSpace: "display-p3" });
		if (!size || !ctx) return;
		const scale = wheelEl.win.devicePixelRatio;
		canvas.width = canvas.height = size * scale;
		ctx.scale(scale, scale);
		const count = Math.floor(size / DOT_GAP_PX);
		const knobs = huesOf(style).map((hue) => this.place(hue));
		for (let i = 0; i < count * count; i++) {
			const x = ((i % count) + 0.5) / count - 0.5;
			const y = (Math.floor(i / count) + 0.5) / count - 0.5;
			const out = Math.hypot(x, y) / RIM;
			/* Past the rim they dwindle, which makes the grid round. */
			const fade = Math.clamp(1 - (out - 1) / 0.14, 0, 1);
			if (!fade) continue;
			const near = Math.max(...knobs.map((knob) => Math.exp(-(((Math.hypot(x - knob.x, y - knob.y) * size) / SWELL_REACH_PX) ** 2))));
			ctx.globalAlpha = 0.7 + 0.3 * near;
			ctx.fillStyle = colorOf(turn(angleOf({ x, y })), Math.min(1, out) * 100);
			ctx.beginPath();
			ctx.arc((x + 0.5) * size, (y + 0.5) * size, (DOT_PX + SWELL_PX * near) * fade, 0, 2 * Math.PI);
			ctx.fill();
		}
	}
}
