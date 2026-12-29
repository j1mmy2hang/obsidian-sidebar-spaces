# Contributing

Thanks for helping to improve Sidebar Spaces.

## Report a bug

Open an issue with:

- what you did, what you expected and what happened
- your Obsidian version, plugin version and device
- whether the space shows a folder, a base or handpicked notes
- a screenshot or recording, if it helps

Check first that it still happens with other plugins turned off.

## Suggest a feature

Open an issue before you write code. The plugin is kept small on purpose, so
describe the problem you want solved, not only the feature.

## Change the code

You need Node.js 24 or later.

1. Clone the repository into `<vault>/.obsidian/plugins/sidebar-spaces/`. Use a
   test vault, not your own notes.
2. Run `npm install`, then `npm run dev` to rebuild on every change.
3. Reload the plugin in Obsidian to see the change.
4. Run `npm run build` and `npm test` before you open a pull request.

Please keep each pull request to one change, and add a screenshot if it changes
how something looks. The README lists what each source file does. Anything taken
from outside Obsidian's public API belongs in `src/internals.ts`, with a fallback.

By contributing, you agree that your work is released under the MIT license.
