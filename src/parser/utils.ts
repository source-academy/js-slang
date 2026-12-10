import { parseExpressionAt as acornParseAt, ecmaVersion, type Node, type Position } from 'acorn';
import type { SourceLocation } from 'estree';

import { DEFAULT_ECMA_VERSION } from '../constants';
import type { SourceError } from '../errors/base';
import { MissingSemicolonError, TrailingCommaError } from './errors';
import type { AcornOptions } from './types';

/**
 * Generates options object for acorn parser
 *
 * @param ecmaVersion ECMA version
 * @param errors error container
 * @param throwOnError throw on error if true else push to error container and resume exec
 * @param options partial acorn options
 * @returns
 */
export const createAcornParserOptions = (
  ecmaVersion: ecmaVersion,
  errors?: SourceError[],
  options?: Partial<AcornOptions>,
  throwOnError?: boolean,
): AcornOptions => ({
  ecmaVersion,
  sourceType: 'module',
  locations: true,
  onInsertedSemicolon(_tokenEndPos: number, tokenPos: Position) {
    const error = new MissingSemicolonError(
      positionToSourceLocation(tokenPos, options?.sourceFile),
    );
    if (throwOnError) throw error;
    errors?.push(error);
  },
  onTrailingComma(_tokenEndPos: number, tokenPos: Position) {
    const error = new TrailingCommaError(positionToSourceLocation(tokenPos, options?.sourceFile));
    if (throwOnError) throw error;
    errors?.push(error);
  },
  ...options,
});

/**
 * Parses a single expression at a specified offset
 *
 * @param programStr program string
 * @param offset position offset
 * @param ecmaVersion ECMA version
 * @returns acorn AST Node if parse succeeds else null
 */
export function parseAt(
  programStr: string,
  offset: number,
  ecmaVersion: ecmaVersion = DEFAULT_ECMA_VERSION,
): Node | null {
  try {
    return acornParseAt(programStr, offset, { ecmaVersion });
  } catch {
    return null;
  }
}

/**
 * Converts acorn parser Position object to SourceLocation object
 *
 * @param position acorn Position object
 * @returns SourceLocation
 */
export const positionToSourceLocation = (position: Position, source?: string): SourceLocation => ({
  start: { ...position },
  end: { ...position, column: position.column + 1 },
  source,
});
