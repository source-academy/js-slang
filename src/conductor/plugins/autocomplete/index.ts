import {
  type AnalysisPosition,
  type AnalysisRange,
  type AutoCompleteEntry,
  type SyntaxHighlightData,
  WEB_PLUGIN_ID,
} from '@sourceacademy/common-autocomplete';
import type { IChannel, IConduit } from '@sourceacademy/conductor/conduit';
import type { IRunnerPlugin } from '@sourceacademy/conductor/runner';
import { BaseAutoCompleteRunnerPlugin } from '@sourceacademy/runner-autocomplete';
import { parse as acornLooseParse } from 'acorn-loose';

import { ACORN_PARSE_OPTIONS } from '../../../constants';
import type { Chapter } from '../../../langs';
import {
  findDeclaration,
  findUndeclaredName,
  getAllOccurrencesInScope,
  getScope,
} from './analysis';
import { toRange, toSourcePosition } from './analysis/protocol';
import sourceMode from './mode';
import { getDocumentation, getNames } from './resolver';

export default class AutoCompletePlugin extends BaseAutoCompleteRunnerPlugin {
  private readonly chapter: Chapter;

  constructor(
    _conduit: IConduit,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    channels: IChannel<any>[],
    chapter: Chapter,
  ) {
    super(_conduit, channels);
    this.chapter = chapter;
  }

  get mode(): SyntaxHighlightData {
    return sourceMode(this.chapter);
  }

  autocomplete(code: string, row: number, column: number): AutoCompleteEntry[] {
    // Tolerant, not the real parser: the buffer is normally *invalid* Source while a student is
    // mid-keystroke (an unclosed paren, a dangling comma, a statement that hasn't been finished
    // yet), and completions need to keep working through that, not just on code that would
    // actually run. Same parser js-slang's own editor tooling already uses for this reason
    // (`parser/utils.ts`'s `looseParse`) — called directly here rather than through that wrapper,
    // since this call site has no `Context` to hand it and doesn't need one: nothing here reports
    // the recovered syntax errors `looseParse` would otherwise push onto `context.errors`.
    const program = acornLooseParse(code, ACORN_PARSE_OPTIONS);
    return getNames(program, code, row, column, this.chapter);
  }

  // The analysis parses tolerantly too (see `analysis/index.ts`), and the same for every chapter:
  // the chapters differ in which syntax they reject, which scope analysis does not care about.

  override occurrences(code: string, position: AnalysisPosition): AnalysisRange[] {
    // In the order of the code: the analysis finds them in the order that it walks the tree.
    return getAllOccurrencesInScope(code, toSourcePosition(position))
      .map(toRange)
      .sort((a, b) => a.start.line - b.start.line || a.start.character - b.start.character);
  }

  /** The declaration of the name, which is the name itself where it is on a declaration. */
  override definition(code: string, position: AnalysisPosition): AnalysisRange | null {
    const declaration = findDeclaration(code, toSourcePosition(position));
    return declaration ? toRange(declaration) : null;
  }

  hover(
    code: string,
    position: AnalysisPosition,
  ): { range: AnalysisRange; docHTML: string } | null {
    const identifier = findUndeclaredName(code, toSourcePosition(position));
    if (!identifier) return null;
    const docHTML = getDocumentation(identifier.name, this.chapter);
    return docHTML ? { range: toRange(identifier.loc!), docHTML } : null;
  }

  override scope(code: string, position: AnalysisPosition): AnalysisRange[] {
    return getScope(code, toSourcePosition(position)).map(toRange);
  }
}

export function registerAutoCompletePlugin(conductor: IRunnerPlugin, chapter: Chapter): void {
  conductor.registerPlugin(AutoCompletePlugin, chapter);
  void conductor.hostLoadPlugin(WEB_PLUGIN_ID);
}
