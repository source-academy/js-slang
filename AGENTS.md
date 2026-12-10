# Instructions for AI agents

## Commands

Use the scripts in `package.json`, not the tools directly. The repository uses Yarn (`corepack enable`); never npm, CI rejects a `package-lock.json`.

* Format: `yarn format` (Prettier; `yarn format:ci` lists unformatted files).
* Lint: `yarn eslint`
* Unused files and dependencies: `yarn knip` (CI runs it; configuration in `knip.jsonc`). A dependency or file that is used only through a path or a string needs an entry there, with the reason.
* Test: `yarn test` (Vitest; it watches in a terminal, so run `yarn vitest run src/stepper` to run one folder once). CI runs `yarn test-coverage`.
* Build: `yarn build` (tsc, the published library) and `yarn build:evaluators` (bundles the Conductor evaluators). Neither covers the other, and CI runs both.
* After changing `docs/lib/*.js`, run `yarn autocomplete` and commit the regenerated `src/conductor/plugins/autocomplete/builtins/*.json`; CI fails when they are out of date.
* In a git worktree, run `yarn install` there first.

## Comments

* Write no comment by default. Add one only to say why: a constraint, a non-obvious decision, a workaround, an invariant, or a trap.
* Never say what the code already says. Never tell history: no issue or pull request numbers (a TODO is the exception, below), review findings, "used to" or "previously". That belongs in the commit message and the pull request.
* No commented-out code. Delete it; git remembers.
* A TODO links an issue: `TODO(#123): ...`. This is the one place for an issue number in a comment, because the link is what keeps the TODO from rotting.
* When you change or delete code, fix or delete the comments about it.
* Documentation comments only on exported API, one to three lines unless they state a contract.
* Generated, never hand-edited: `src/conductor/plugins/autocomplete/builtins/*.json` (`yarn autocomplete`) and `docs/source` (`yarn jsdoc`, not committed).
* Leave alone when cleaning up comments: `docs/jsdoc/templates` (a modified copy of JSDoc's default template), and `docs/lib/*.js`, the library definitions: their comments are the Source documentation and the autocomplete data, so keep them.
* To clean up existing comments, follow the guide <https://docs.sourceacademy.org/developer/comment-cleanup> (source: `app/developer/comment-cleanup.md` in the `docs` repository).
