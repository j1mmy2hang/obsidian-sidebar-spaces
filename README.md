<br>
<p align="center">
  <img src="assets/banner-1.png" alt="Swipe your Obsidian sidebar like Arc Spaces. Sidebar panes fan out beside an Obsidian window that shows the Work space." width="100%">
</p>
<p align="center">
  <img src="assets/banner-2.png" alt="Arc spaces, now in your Obsidian sidebar. Five spaces stacked in layers above an Obsidian window." width="100%">
</p>

<h4 align="center">Sidebar Spaces lets you create custom, swipeable spaces in sidebar from folders, Obsidian Bases or notes you pick by hand.</h4>

<p align="center">
  <img src="assets/demo-v4.gif" alt="Swiping between spaces in the sidebar, then making a new one from a filter" width="100%">
</p>

## A space is based on a folder, an Obsidian base, or your own picks

### Folder-based Space

A space is everything under a folder. Notes and subfolders. 
Choose this if you want to preserve folders in your spaces. 

### Obsidian-base-based Space

A space shows notes returned by an Obsidian base. 
This could be an existing base you own, or you can design one for the space (saved in plugin setting)

### Handpicked Space

A space shows only the notes and folders you choose, from anywhere in your vault. 
Your files stay where they are.


## Use

1. Turn the plugin on. Your spaces open in the left sidebar.
2. Select **Create a space**, then choose a folder, a base, or handpick notes.
3. Add a few more, and swipe sideways in the sidebar to move between them. You can also click the icons at the bottom.

- **Edit a space:** select the sliders beside its name, or right-click its icon at the bottom.
- **Add a space:** right-click an icon at the bottom and select **New space**. On mobile, touch and hold it.
- **Hide the name or the buttons beside it, or move the buttons below it:** go to Settings → Sidebar Spaces.
- **Add a new note or folder:** in a folder space, select the buttons beside its name.
- **Handpick notes:** tick them while making or editing the space, or select **+** beside the space's name. You can also right-click the space's icon and select **Add note or folder**.
  To add the note you are in, run **Add current note to a space**.
- **Sort a space:** select the sort button beside its name. A folder or handpicked space has the same options as the File Explorer.
  A base sorts by any property, or several, just as in Bases.
- **Collapse or expand all folders or groups:** select the arrows beside the space's name, or right-click its icon.
- **Pin a note or folder:** drag it to the top of a space, or right-click it and select **Pin**. Pins stay on top, apart from the rest; drag them to change their order, or below them to unpin.
- **Move a note between handpicked spaces:** right-click it in the space, or run **Move current note to another space**. **Remove** works the same way.
- **Style a space:** a new space starts with a color of its own. To change it, edit the space and select the palette beside its name, or **×** to remove it.
  Pick a color on the wheel or from [Flexoki](https://stephango.com/flexoki), and add up to two more with **+** for a gradient. Then set how much it tints the sidebars and tab bar, how much of your desktop shows through (macOS only), and its grain (desktop only). Text stays readable whatever you pick.
  On desktop, your notes take on a trace of the color too, as tinted paper does. To keep them plain, select the page in the corner of the wheel.
- **See notes as cards:** go to Settings → Sidebar Spaces → Note style, and choose **Cards**.
  A folder or group then opens beside the list, with each of its notes as a card: its name, first words and date. Notes at the top of a space stay in the list.
  A folder shows all notes in it and its subfolders, the newest first, under their dates, until you sort the space another way. Its arrow unfolds its subfolders. A space with only notes shows them all as cards. Where there is no room for two panes, as on a phone, the cards take the place of the list.
- **Reorder spaces:** drag an icon sideways. On mobile, go to Settings → Sidebar Spaces.
- **Delete a space:** right-click its icon or select its name, then select **Delete space**. You can also do it in Settings → Sidebar Spaces.
- **Use the keyboard:** set hotkeys for **Next space**, **Previous space**, or **Go to** any one space.
- **Closed the sidebar tab?** Run **Show spaces** from the command palette.


## Good to know

- needs Obsidian 1.13 and the Bases core plugin.
- works on mobile too
- spaces sync with your plugin settings. so if you want to sync spaces, in Obsidian Sync, turn on syncing for
  community plugin settings.

## Install

1. In Obsidian, go to Settings → Community plugins → Browse.
2. Search for **Sidebar Spaces**, then select **Install** and **Enable**.

Alternatively, install it by hand -- copy `main.js`, `manifest.json` and `styles.css` from the
[latest release](https://github.com/j1mmy2hang/obsidian-sidebar-spaces/releases/latest)
into `<vault>/.obsidian/plugins/sidebar-spaces/`, then turn it on in Settings →
Community plugins.

## Develop

```sh
npm install
npm run dev     # rebuild on change
npm run build   # type-check, then bundle
npm test
```

| File | Job |
| --- | --- |
| `src/main.ts` | Loads the plugin, and keeps the spaces and settings |
| `src/settings.ts` | The settings tab |
| `src/base-view.ts` | Runs a base and passes on its results |
| `src/path-watch.ts` | Follows folders and notes and passes them on |
| `src/tree.ts` | Turns a folder, results or picks into rows; no DOM |
| `src/space-list.ts` | Draws rows or cards, only those near the window |
| `src/cards-pane.ts` | The pane of cards beside a list |
| `src/card.ts` | Reads what the cards in sight say of their notes |
| `src/preview.ts` | Turns a note into its first words, and a time into a date; no DOM |
| `src/spaces-view.ts` | The pane, the swipe and the switcher |
| `src/space-editor.ts` | Edit and create dialogs |
| `src/style.ts` | What a space's style is, and how the window wears it |
| `src/style-picker.ts` | The color wheel, sliders and dial |
| `src/pick-list.ts` | The search and ticks for handpicking |
| `src/internals.ts` | The few things taken from outside the public API, each with a fallback |

The plugin never writes to a `.base` file. Bases does that, so the two cannot
overwrite each other. A space's own base is a code block drawn outside any note;
`src/internals.ts` catches what Bases saves to it, and checks each time the editor
opens that saves still arrive.

## Licence

MIT

## Acknowledgements

- Inspired by spaces in [Arc](https://arc.net) by The Browser Company. Not affiliated.
- The cards are inspired by [Notebook Navigator](https://github.com/johansan/notebook-navigator) by Johan Sanneblad. Not affiliated, and none of its code is used.
- The demo uses [kepano's vault](https://github.com/kepano/kepano-obsidian).
