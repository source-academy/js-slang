# The editor commands of JavaScript

JavaScript declares three editor commands, keyboard shortcuts of the Source Academy editor that look at the name under the cursor. This note is for people who work on them. The learner's document is [`specs/javascript_editor_shortcuts.tex`](specs/javascript_editor_shortcuts.tex), published at <https://docs.sourceacademy.org/javascript/javascript_editor_shortcuts.pdf> and linked from the welcome texts of JavaScript §1 to §4 in the language directory. The keys in the two have to say the same. How any language declares editor commands is in the [guide](https://docs.sourceacademy.org/developer/declaring-editor-commands).

| Id                     | Keys (`Mod` is Ctrl, or Command on a Mac) | What it does                                                                                          |
| ---------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `bring-to-declaration` | `Mod-B`                                   | Moves the cursor to the declaration; for a name of the library or a keyword, opens its documentation. |
| `modify-occurrences`   | `Mod-M`                                   | Selects every occurrence of the name in its scope, in the order of the code.                          |
| `highlight-scope`      | `Mod-Shift-H`                             | Marks the scope of the name that is declared under the cursor.                                        |

The host decides the keys; these are suggestions.

## Where it is

- The plugin is `src/conductor/plugins/editorCommands/index.ts`. `SourceEvaluator`, `SourceCseEvaluator` and `SourceStepperEvaluator` register it next to the autocomplete plugin, with the chapter.
- It uses the analysis of the autocomplete plugin (`src/conductor/plugins/autocomplete/analysis`). The conversion between the analysis' positions (acorn's, with 1-based lines) and the editor's (0-based) is in `analysis/protocol.ts`, used by both plugins.
- The autocomplete plugin still answers the older analysis requests, so that a host that does not know the editor commands keeps working. A host that does prefers the declared commands.

## What bring to declaration opens

The name at the cursor is read with acorn's tokenizer, so a string, a comment and a property (`x.display`) have none. If the program declares the name, the cursor moves there, also for a name of the library that the program redeclares. Otherwise:

- a function of the library at the chapter (the list that the editor colors as `support.function`, from `builtinsByMeta` in `highlight-rules.ts`) opens its entry in the documentation of the chapter, through the `openDocumentation` effect with the name;
- `const`, `let` and `function` (colored as `storage.type`) open the start of the documentation;
- anything else, including a constant such as `math_PI`, does nothing.

The host opens a tab ahead of the answer only for the names that it colors that way, so the plugin has to answer `openDocumentation` for those and no others. Change the two together.

## Tests

`src/conductor/plugins/editorCommands/__tests__/index.test.ts` connects the plugin to the real `EditorCommandsWebPlugin` over a pair of channels and calls the commands, so the declaration, the keys and the effects are tested as the host receives them. It does not test the binding in the editor.

## Trying it in the app

Build the evaluator that you want to try, for example `EVALUATOR=SourceEvaluator1 yarn rollup -c rollup.evaluator.mjs`, and serve `dist` with CORS. Copy the language directory's `directory.json`, change the `path` of that evaluator to your server, and start the frontend with `REACT_APP_LANGUAGE_DIRECTORY_URL` set to your copy. The shortcuts list of the Playground then shows the descriptions of this plugin.

## What has been tried

Pressing the keys in Chrome on a Mac, with the plugin built locally as above: JavaScript §1 with js2js. The other evaluators and chapters register the same plugin and have not been run in the browser. Windows and Linux keys have not been tried.
