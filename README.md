<br>
<p align="center">
  <img src="assets/hero-realistic.png" alt="Sidebar Spaces: the “spaces” we love from Arc Browser, in Obsidian sidebar. An Obsidian window with a Library space in its sidebar, and more spaces lined up beside it." width="100%">
</p>

<h4 align="center">Sidebar Spaces lets you create custom, swipeable spaces from folders or Obsidian Bases.</h4>

<br>
<p align="center">
  <img src="assets/demo-v4.gif" alt="Swiping between spaces in the sidebar, then making a new one from a filter" width="100%">
</p>

<br>

## A space is based on a folder or an Obsidian base

### Folder-based Space

A space is everything under a folder. Notes and subfolders. 
Choose this if you want to preserve folders in your spaces. 

### Obsidian-base-based Space

A space shows notes returned by an Obsidian base. 
This could be an existing base you own, or you can design one for the space (saved in plugin setting)


## Use

Everything should be quite intuitive. 


## Good to know

- needs Obsidian 1.13 and the Bases core plugin.
- works on mobile too
- spaces sync with your plugin settings. so if you want to sync spaces, in Obsidian Sync, turn on syncing for
  community plugin settings.

## Install

Copy `main.js`, `manifest.json` and `styles.css` from a release into
`<vault>/.obsidian/plugins/sidebar-spaces/`, then turn it on in Settings →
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
| `src/base-view.ts` | Runs a base and passes on its results |
| `src/folder-watch.ts` | Follows a folder and passes it on |
| `src/tree.ts` | Turns a folder or results into rows; no DOM |
| `src/space-list.ts` | Draws rows, only those near the window |
| `src/spaces-view.ts` | The pane, the swipe and the switcher |
| `src/space-editor.ts` | Edit and create dialogs |
| `src/internals.ts` | The few things taken from outside the public API, each with a fallback |

The plugin never writes to a `.base` file. Bases does that, so the two cannot
overwrite each other. A space's own base is a code block drawn outside any note;
`src/internals.ts` catches what Bases saves to it, and checks each time the editor
opens that saves still arrive.

## Licence

MIT

## Acknowledgements

- Inspired by spaces in [Arc](https://arc.net) by The Browser Company. Not affiliated. 
- The demo uses [kepano's vault](https://github.com/kepano/kepano-obsidian).