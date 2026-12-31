import { SourceMapConsumer } from 'source-map';

import createContext from './createContext';
import type { Context, ExecutionMethod, Result } from './types';
import type { ImportOptions } from './modules/moduleTypes';

import type { SourceError } from './errors/base';
import { getVerboseErrors } from './utils/verboseErrors';

export interface IOptions {
  steps: number;
  stepLimit: number;
  executionMethod: ExecutionMethod;
  isPrelude: boolean;
  envSteps: number;

  importOptions: ImportOptions;

  /**
   * Set this to true if source file information should be
   * added when parsing programs into ASTs
   *
   * Set to null to let js-slang decide automatically
   */
  shouldAddFileName: boolean | null;

  /**
   * Forces the transpiler runner to dual-compile (async mode) even when this particular chunk's own
   * program contains no `import`. `runners.transpiler` already switches to async mode on its own for a
   * program that imports something directly (`hasImports`); this is for the *other* half of that
   * decision — a chunk with no import of its own that may still *reach* a binding an earlier chunk
   * imported (a previously-loaded module's export, still in scope via the REPL's persistent eval
   * chain). A caller that loads Conductor modules (`SourceEvaluator`) is expected to set this once
   * true for the remainder of that evaluator's lifetime, the moment any chunk has ever imported
   * anything — see source-academy/js-slang#2081's design doc for why this is coarser than strictly
   * necessary (no reachability analysis, just "has this session touched a module at all") and why
   * that's an acceptable simplification for now.
   */
  forceAsyncTranspile: boolean;
}

// needed to work on browsers
if (typeof window !== 'undefined') {
  SourceMapConsumer.initialize({
    'lib/mappings.wasm': 'https://unpkg.com/source-map@0.8.0/lib/mappings.wasm',
  });
}

export function parseError(errors: SourceError[], verbose: boolean = getVerboseErrors()): string {
  const errorMessagesArr = errors.map(error => {
    // FIXME(#2131): Either refactor the parser to output an ESTree-compliant AST, or modify the ESTree types.
    const filePath = error.location?.source ? `[${error.location.source}] ` : '';
    const line = error.location?.start?.line ?? -1;
    const column = error.location?.start?.column ?? -1;

    if (!error.explain) {
      console.error('Unhandled error', error);
    }

    const explanation = error.explain();

    if (verbose) {
      // TODO(#2131) currently elaboration is just tagged on to a new line after the error message itself. find a better
      // way to display it.
      const elaboration = error.elaborate();
      return line < 1
        ? `${filePath}${explanation}\n${elaboration}\n`
        : `${filePath}Line ${line}, Column ${column}: ${explanation}\n${elaboration}\n`;
    } else {
      return line < 1 ? explanation : `${filePath}Line ${line}: ${explanation}`;
    }
  });
  return errorMessagesArr.join('\n');
}

export { Context, createContext, Result };
