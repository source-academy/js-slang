# js-slang

Open-source implementations of the teaching language family _JavaScript §1_ to _§4_. These are a series of small subsets of JavaScript, designed for teaching university-level programming courses for computer science majors, following Structure and Interpretation of Computer Programs, JavaScript Adaptation (<https://sourceacademy.org/sicpjs/>).

## Build and test

You need Node 24 (the version in `.node-version`; see the [Node.js version](https://docs.sourceacademy.org/developer/node-version) page) and the version of `yarn` in `package.json` (`corepack enable`). On Windows, develop in WSL2 or Git Bash; js-slang is not tested natively on Windows.

```bash
yarn install
yarn build               # the library
yarn build:evaluators    # the Conductor evaluators
yarn test
```

## Documentation

- [Working on js-slang](docs/development.md): trying a change in a local Source Academy, regression tests, error messages, the language documentation and the SICP package.
- [The JavaScript languages](https://docs.sourceacademy.org/javascript).

## License

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

All sources in this repository are licensed under the [Apache License Version 2][apache2].

[apache2]: https://www.apache.org/licenses/LICENSE-2.0.txt
