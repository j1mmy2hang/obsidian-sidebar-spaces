import { PluginSettingTab } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type SidebarSpacesPlugin from "./main.ts";

export class SpacesSettingTab extends PluginSettingTab {
	icon = "lucide-gallery-horizontal-end";

	constructor(private plugin: SidebarSpacesPlugin) {
		super(plugin.app, plugin);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const { plugin } = this;
		return [
			{
				type: "list",
				heading: "Spaces",
				cls: "sidebar-spaces-spaces",
				emptyState: "No spaces yet. Add one to start.",
				/* Not pages: Obsidian gives pages no drag handle or delete button. */
				items: plugin.settings.spaces.map((space) => ({
					id: space.id,
					name: space.name,
					icon: space.icon,
					action: () => plugin.editSpace(space),
				})),
				addItem: { name: "New space", action: () => plugin.promptNewSpace() },
				onReorder: (from, to) => void plugin.moveSpace(from, to),
				onDelete: (index) => {
					/* The list has already dropped the row, and it may yet stay. */
					this.update();
					plugin.confirmRemoveSpace(plugin.settings.spaces[index]);
				},
			},
			{
				type: "group",
				heading: "Appearance",
				cls: "sidebar-spaces-appearance",
				items: [
					{
						name: "Show space name",
						control: { type: "toggle", key: "showName" },
					},
					{
						name: "Show action buttons",
						visible: () => plugin.canShowActions(),
						control: { type: "toggle", key: "showActions" },
					},
					{
						name: "Action button position",
						visible: () => plugin.showsActions(),
						control: { type: "dropdown", key: "actionPosition", options: { beside: "Beside the name", below: "Below the name" } },
					},
					{
						name: "Note style",
						control: { type: "dropdown", key: "noteStyle", options: { default: "Default", cards: "Cards" } },
					},
				],
			},
		];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		await super.setControlValue(key, value);
		this.plugin.syncViews();
		this.refreshDomState();
	}
}
