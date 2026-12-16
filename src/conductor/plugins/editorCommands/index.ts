import {
  type EditorCommandDescriptor,
  type EditorCommandEffect,
  type EditorPosition,
  WEB_PLUGIN_ID,
} from '@sourceacademy/common-editor-commands';
import type { IChannel, IConduit } from '@sourceacademy/conductor/conduit';
import type { IRunnerPlugin } from '@sourceacademy/conductor/runner';
import {
  BaseEditorCommandsRunnerPlugin,
  type EditorCommandContext,
} from '@sourceacademy/runner-editor-commands';
import { type Token, tokenizer, tokTypes as tt } from 'acorn';

import { ACORN_PARSE_OPTIONS } from '../../../constants';
import type { Chapter } from '../../../langs';
import { findDeclaration, getAllOccurrencesInScope, getScope } from '../autocomplete/analysis';
import { toRange, toSourcePosition } from '../autocomplete/analysis/protocol';
import { builtinsByMeta } from '../autocomplete/highlight-rules';

export const BRING_TO_DECLARATION = 'bring-to-declaration';
export const MODIFY_OCCURRENCES = 'modify-occurrences';
export const HIGHLIGHT_SCOPE = 'highlight-scope';

// The keys are in `docs/specs/javascript_editor_shortcuts.tex`, which has to say the same.
const COMMANDS: EditorCommandDescriptor[] = [
  {
    id: BRING_TO_DECLARATION,
    title: 'Bring to declaration',
    description:
      'Move the cursor to where the name under it is declared. For a name of the library of the language, open its documentation.',
    keys: ['Mod-B'],
    opensDocumentation: true,
  },
  {
    id: MODIFY_OCCURRENCES,
    title: 'Modify occurrences',
    description: 'Select every occurrence of the name under the cursor, to change them together.',
    keys: ['Mod-M'],
  },
  {
    id: HIGHLIGHT_SCOPE,
    title: 'Highlight scope',
    description: 'Mark the scope of the name that is declared under the cursor.',
    keys: ['Mod-Shift-H'],
  },
];

// The keywords that the editor colors as `storage.type`: the ones that have a page.
const DOCUMENTED_KEYWORDS = new Set(['const', 'let', 'function']);

/**
 * The name or keyword at the cursor, read with the tokenizer: a string, a comment and a property
 * (`x.display`) have none. An unclosed string stops the tokenizer.
 */
function wordAt(code: string, { line, character }: EditorPosition): string | undefined {
  const lines = code.split('\n');
  let offset = character;
  for (let i = 0; i < line; i++) {
    offset += (lines[i]?.length ?? 0) + 1;
  }
  let previous: Token | undefined;
  try {
    for (const token of tokenizer(code, ACORN_PARSE_OPTIONS)) {
      if (token.start > offset) {
        break;
      }
      if (offset <= token.end && (token.type === tt.name || token.type.keyword !== undefined)) {
        return previous?.type === tt.dot ? undefined : code.slice(token.start, token.end);
      }
      previous = token;
    }
  } catch {
    // The code is not valid from here on; what was found before is all there is.
  }
  return undefined;
}

/** Declares the editor commands of Source, and runs them with the analysis of `autocomplete/analysis`. */
export default class SourceEditorCommandsPlugin extends BaseEditorCommandsRunnerPlugin {
  private readonly libraryFunctions: ReadonlySet<string>;

  constructor(
    _conduit: IConduit,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    channels: IChannel<any>[],
    chapter: Chapter,
  ) {
    super(_conduit, channels);
    this.libraryFunctions = new Set(builtinsByMeta(chapter).functions);
  }

  get commands(): EditorCommandDescriptor[] {
    return COMMANDS;
  }

  run(commandId: string, { code, cursor }: EditorCommandContext): EditorCommandEffect[] {
    const position = toSourcePosition(cursor);
    switch (commandId) {
      case BRING_TO_DECLARATION: {
        const declaration = findDeclaration(code, position);
        if (declaration) {
          return [{ type: 'moveCursor', position: toRange(declaration).start }];
        }
        const word = wordAt(code, cursor);
        if (word !== undefined && this.libraryFunctions.has(word)) {
          return [{ type: 'openDocumentation', name: word }];
        }
        if (word !== undefined && DOCUMENTED_KEYWORDS.has(word)) {
          return [{ type: 'openDocumentation' }];
        }
        return [];
      }
      case MODIFY_OCCURRENCES:
        return [
          {
            type: 'select',
            // The analysis finds them in tree order, not in the order of the code.
            ranges: getAllOccurrencesInScope(code, position)
              .map(toRange)
              .sort((a, b) => a.start.line - b.start.line || a.start.character - b.start.character),
          },
        ];
      case HIGHLIGHT_SCOPE:
        return [{ type: 'highlight', ranges: getScope(code, position).map(toRange) }];
      default:
        throw new Error(`The command "${commandId}" is not offered.`);
    }
  }
}

export function registerEditorCommandsPlugin(conductor: IRunnerPlugin, chapter: Chapter): void {
  conductor.registerPlugin(SourceEditorCommandsPlugin, chapter);
  void conductor.hostLoadPlugin(WEB_PLUGIN_ID);
}
