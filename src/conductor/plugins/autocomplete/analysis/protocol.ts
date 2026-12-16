import type { AnalysisPosition, AnalysisRange } from '@sourceacademy/common-autocomplete';
import type es from 'estree';

import type { SourcePosition } from './index';

/** The analysis has acorn's positions (`line` 1-based); the editor's protocol is 0-based, as LSP is. */
export const toSourcePosition = ({ line, character }: AnalysisPosition): SourcePosition => ({
  line: line + 1,
  column: character,
});

export const toRange = ({ start, end }: es.SourceLocation): AnalysisRange => ({
  start: { line: start.line - 1, character: start.column },
  end: { line: end.line - 1, character: end.column },
});
