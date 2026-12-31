import { parse } from 'acorn';
import { parse as acornLooseParse } from 'acorn-loose';
import type es from 'estree';

import { ACORN_PARSE_OPTIONS } from '../../../../constants';
import { findDeclarationNode, findIdentifierNode } from './finder';
import { getAllOccurrencesInScopeHelper, getScopeHelper } from './scope-refactoring';

/**
 * Where something is in the code as acorn has it: `line` is 1-based, `column` is 0-based. (The
 * analysis protocol of the editor is 0-based throughout, as LSP is; the plugin converts.)
 */
export type SourcePosition = { line: number; column: number };

/**
 * The code as a program, tolerantly: the buffer is normally *invalid* Source while a student is
 * mid-keystroke, and the analysis has to keep working through that, as the completions do. With
 * the locations that the analysis is about.
 */
export function looseParse(code: string): es.Program {
  const options = { ...ACORN_PARSE_OPTIONS, locations: true };
  // acorn-loose guesses where a block ends from the indentation, even in code that needs no
  // guessing, so it gets only the code that does not parse. `module` is for the imports.
  try {
    return parse(code, { ...options, sourceType: 'module' }) as es.Program;
  } catch {
    return acornLooseParse(code, options);
  }
}

/**
 * Where the name at `loc` is declared; that is `loc` itself if it is on a declaration. `null` if it
 * is not at a name, or the name is not declared in the code (a name of the language's library, say).
 */
export function findDeclaration(code: string, loc: SourcePosition): es.SourceLocation | null {
  const program = looseParse(code);
  const identifierNode = findIdentifierNode(program, loc);
  if (!identifierNode) {
    return null;
  }
  return findDeclarationNode(program, identifierNode)?.loc ?? null;
}

/**
 * The name at `loc` if the code does not declare it, so that it can only be a name of the library.
 * A position just after the name is not on it.
 */
export function findUndeclaredName(code: string, loc: SourcePosition): es.Identifier | null {
  const program = looseParse(code);
  const identifierNode = findIdentifierNode(program, loc);
  if (!identifierNode?.loc || identifierNode.loc.end.column === loc.column) {
    return null;
  }
  return findDeclarationNode(program, identifierNode) ? null : identifierNode;
}

/** The ranges of the scope of the name that is declared at `loc`; none if `loc` is not a declaration. */
export function getScope(code: string, loc: SourcePosition): es.SourceLocation[] {
  const program = looseParse(code);
  const identifierNode = findIdentifierNode(program, loc);
  if (!identifierNode) {
    return [];
  }
  const declarationNode = findDeclarationNode(program, identifierNode);
  if (!declarationNode || declarationNode.loc == null || identifierNode !== declarationNode) {
    return [];
  }
  return getScopeHelper(declarationNode.loc, program, identifierNode.name);
}

/** Every occurrence, within its scope, of the name at `loc`; none if it is not declared in the code. */
export function getAllOccurrencesInScope(code: string, loc: SourcePosition): es.SourceLocation[] {
  const program = looseParse(code);
  const identifierNode = findIdentifierNode(program, loc);
  if (!identifierNode) {
    return [];
  }
  const declarationNode = findDeclarationNode(program, identifierNode);
  if (declarationNode == null || declarationNode.loc == null) {
    return [];
  }
  const occurrences = getAllOccurrencesInScopeHelper(
    declarationNode.loc,
    program,
    identifierNode.name,
  );
  // The declaration is one of them. The walk finds the declaration of a variable, a function or a
  // parameter, but not that of a name that is imported.
  const { start, end } = declarationNode.loc;
  const hasDeclaration = occurrences.some(
    loc =>
      loc.start.line === start.line &&
      loc.start.column === start.column &&
      loc.end.line === end.line &&
      loc.end.column === end.column,
  );
  return hasDeclaration ? occurrences : [declarationNode.loc, ...occurrences];
}
