import type { Program } from 'estree';
import * as _ from 'lodash';
import type { Context, IOptions, Result } from '..';
import { Chapter } from '../langs';
import type { FileGetter } from '../modules/moduleTypes';
import preprocessFileImports from '../modules/preprocessor';
import { validateFilePath } from '../modules/preprocessor/filePaths';
import { defaultAnalysisOptions } from '../modules/preprocessor/analyzer';
import { defaultLinkerOptions } from '../modules/preprocessor/linker';
import { parse } from '../parser/parser';
import { hasImports } from '../transpiler/transpiler';
import { validateProgram } from '../validator/validator';
import {
  defaultDocsImporter,
  defaultSourceBundleImporter,
  defaultSourceTabImporter,
} from '../modules/loader/importers';
import type { RecursivePartial } from '../utils/typeUtils';
import { setVerboseErrors } from '../utils/verboseErrors';
import runners from './sourceRunner';

export const DEFAULT_SOURCE_OPTIONS: Readonly<IOptions> = {
  steps: 1000,
  stepLimit: -1,
  executionMethod: 'transpiler',
  isPrelude: false,
  envSteps: -1,
  importOptions: {
    ...defaultAnalysisOptions,
    ...defaultLinkerOptions,
    loadTabs: true,
    sourceBundleImporter: defaultSourceBundleImporter,
    sourceTabImporter: defaultSourceTabImporter,
    docsImporter: defaultDocsImporter,
  },
  shouldAddFileName: null,
  forceAsyncTranspile: false,
};

async function sourceRunner(
  program: Program,
  context: Context,
  options: RecursivePartial<IOptions> = {},
): Promise<Result> {
  // It is necessary to make a copy of the DEFAULT_SOURCE_OPTIONS object because merge()
  // will modify it rather than create a new object
  const theOptions = _.merge({ ...DEFAULT_SOURCE_OPTIONS }, options);
  if (context.chapter === Chapter.FULL_JS) {
    return runners.fulljs(program, context, theOptions);
  }

  validateProgram(program, context);
  if (context.errors.length > 0) {
    return {
      status: 'error',
      context,
    };
  }

  // All runners after this point evaluate the prelude.
  if (context.prelude !== null && !options.isPrelude) {
    const prelude = parse(context.prelude, context);
    if (prelude === null) return { status: 'error', context };

    await sourceRunner(prelude, context, {
      ...options,
      isPrelude: true,
      // The transpiler runner picks async (dual) mode per chunk via `hasImports(program) ||
      // forceAsyncTranspile` (see sourceRunner.ts) — the prelude must be compiled in that same mode
      // as the program it is about to run for, or its own higher-order functions (map, filter, ...)
      // stay on the sync trampoline while a program compiled in async mode hands them
      // Promise-returning callbacks. `options.forceAsyncTranspile` alone isn't enough: it reflects
      // only an *earlier* chunk's imports (see SourceEvaluator's `hasEverLoadedAModule`), so it
      // still lags by one chunk — the very chunk that contains the first `import` itself needs
      // `hasImports(program)` checked directly here too.
      forceAsyncTranspile: options.forceAsyncTranspile || hasImports(program),
    });
  }

  if (theOptions.executionMethod === 'cse-machine') {
    if (options.isPrelude) {
      const preludeContext = { ...context, runtime: { ...context.runtime, debuggerOn: false } };
      const result = await runners['cse-machine'](program, preludeContext, theOptions);
      // Update object count in main program context after prelude is run
      context.runtime.objectCount = preludeContext.runtime.objectCount;
      return result;
    }
    return runners['cse-machine'](program, context, theOptions);
  }

  return runners.transpiler(program, context, theOptions);
}

/**
 * Returns both the Result of the evaluated program, as well as
 * `verboseErrors`.
 */
export async function sourceFilesRunner(
  filesInput: FileGetter,
  entrypointFilePath: string,
  context: Context,
  options: RecursivePartial<IOptions> = {},
): Promise<{
  result: Result;
  verboseErrors: boolean;
}> {
  const preprocessResult = await preprocessFileImports(
    filesInput,
    entrypointFilePath,
    context,
    options,
  );

  if (!preprocessResult.ok) {
    return {
      result: { status: 'error', context },
      verboseErrors: preprocessResult.verboseErrors,
    };
  }

  const { verboseErrors, program: preprocessedProgram } = preprocessResult;

  context.previousPrograms.unshift(preprocessedProgram);

  const result = await sourceRunner(preprocessedProgram, context, options);

  return {
    result,
    verboseErrors,
  };
}

/**
 * Evaluates the files in the context. Everything that runs Source in this process goes through
 * here: the Conductor evaluators and the tests.
 *
 * `files` are the files by path, or, where they are not all known, a function that gets the one at
 * a path. With a function, errors name their file only if `shouldAddFileName` says so.
 */
export async function runFiles(
  files: Partial<Record<string, string>> | FileGetter,
  entrypointFilePath: string,
  context: Context,
  options: RecursivePartial<IOptions> = {},
): Promise<Result> {
  let fileGetter: FileGetter;
  if (typeof files === 'function') {
    fileGetter = async filePath => {
      const filePathError = validateFilePath(filePath);
      if (filePathError !== null) throw filePathError;
      return files(filePath);
    };
  } else {
    for (const filePath in files) {
      const filePathError = validateFilePath(filePath);
      if (filePathError !== null) {
        context.errors.push(filePathError);
        return { status: 'error', context };
      }
    }
    fileGetter = filePath => Promise.resolve(files[filePath]);
  }

  const { result, verboseErrors } = await sourceFilesRunner(
    fileGetter,
    entrypointFilePath,
    context,
    {
      ...options,
      shouldAddFileName:
        options.shouldAddFileName ?? (typeof files !== 'function' && Object.keys(files).length > 1),
    },
  );
  setVerboseErrors(verboseErrors);

  return result;
}
