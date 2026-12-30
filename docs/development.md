# Working on js-slang

How to build and test is in the [README](../README.md); this page is for people who work on the code.

## How a program runs

`runFiles` in `src/runner/index.ts` takes the files of a program through these steps.

* **Parsing** (`src/parser/`). Each chapter is a subset of JavaScript. `src/parser/source/syntax.ts` lists the syntax tree nodes with the first chapter that allows each.
* **Imports and exports** (`src/modules/preprocessor/`). Source modules are loaded, and the program's own files are combined into one program; see below.
* **Running**, by one of two runners (`src/runner/sourceRunner.ts`):
  * the **transpiler** (`src/transpiler/`) rewrites the program into JavaScript and evaluates it natively. The rewriting adds what JavaScript does not give: operators, conditions and calls check their operands (`src/utils/operators.ts`), and calls in tail position are returned to a loop instead of growing the stack.
  * the **CSE machine** (`src/cse-machine/`) evaluates the syntax tree step by step, with a *control* (the nodes and instructions still to be evaluated), a *stash* (intermediate values) and a tree of *environments*. The frontend's CSE Machine visualisation is drawn from them.

The **stepper** (`src/stepper/`), which shows evaluation by substitution, is described in [its README](../src/stepper/README.md).

### A program of several files

A file that another file imports becomes a function that takes what that file imports and returns what it exports. The preprocessor calls these functions in topological order of the imports, in a single program, so that the runners need to know nothing about files. Circular imports are an error. Which forms of `import` and `export` a chapter allows is set in `syntax.ts`, like the rest of the syntax.

## Trying a change in a local Source Academy

js-slang has no command-line REPL: it runs as [Conductor](https://github.com/source-academy/conductor) evaluators, which the frontend loads at run time from the URL in the [language directory](https://github.com/source-academy/language-directory).

```bash
yarn build:evaluators SourceEvaluator4    # or no name, to build all of them
npx http-server dist -p 4001 --cors
```

This serves the bundle at `http://localhost:4001/SourceEvaluator4.js`. Run a local copy of the language directory with the evaluator's `path` pointed at that URL, and point your local frontend at it, as described in its [Local testing](https://github.com/source-academy/language-directory#local-testing) instructions.

## Regression tests

`js-slang` comes with an extensive test suite. To run the tests after you made your modifications, run `yarn test`. The regression tests are Vitest snapshots in `__snapshots__` folders. After modifying `js-slang`, carefully inspect any failing regression tests reported in red in the command line. If you are convinced that the regression tests and not your changes are at fault, you can update the regression tests as follows:

```bash
yarn test --updateSnapshot
```

## Error messages

To enable verbose error messages, make `"enable verbose";` the first line of the program.

The error classes are in `src/errors/` and `src/parser/errors.ts`. Each has `explain()` and `elaborate()`: `explain()` returns the most basic information about what went wrong, and is always shown; `elaborate()` holds any further details, such as how to correct the mistake, and is shown only in verbose mode.

Write test cases for the functionality that you add.

## Building the language documentation

[The JavaScript documentation](https://docs.sourceacademy.org/javascript) is built from the library sources in `docs/lib/*.js` and the specifications in `docs/specs`. The specifications need `make` and LaTeX (known to work: `latexmk` 4.52c, pdfTeX from TeX Live 2017).

```bash
yarn install
yarn jsdoc                 # the web pages, in docs/source
cd docs/specs && make      # the PDF documents
```

To read the web pages, run `python3 -m http.server 8000` in `docs/source`.

The frontend's autocomplete shows documentation from the same library sources. After changing `docs/lib/*.js`, run `yarn autocomplete` and commit the regenerated files in `src/conductor/plugins/autocomplete/builtins`; CI fails when they are out of date.

## The SICP package

`sicp_publish` is the npm package `sicp`. To publish it, set the version in `sicp_publish/package.json`, then:

```bash
yarn build
node scripts/build_sicp_package.mjs
cd sicp_publish && npm publish
```

## Talks and Presentations

- **How `js-slang` works under the hood** (17th Jan 2023 – The Gathering) ([slides](https://docs.google.com/presentation/d/1GFR39iznBZxWv948zUsmcbCSSDasm4xYs3Jc5GF7A3I/edit?usp=sharing))
