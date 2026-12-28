import type es from 'estree';

import type { BlockFrame, DefinitionNode, Node } from '../../../../types';
import { simple } from '../../../../utils/ast/walkers';
import assert from '../../../../utils/assert';
import { isInLoc } from './finder';

/**
 * This file parses the original AST Tree into another tree with a similar structure
 * This new scope tree is far simplified and contains only two types of nodes
 * The first is called a DefinitionNode, which represents any form of const, let or function definition
 * The second is a BlockFrame. For normal blocks, it is everything within the curly braces
 * However, for conditionals, loops and functions and the like, it includes the related stuff outside of the curly braces
 * For example, for the arguments in the function definition, it will be part of the function's BlockFrame and not the parents.
 * BlockFrames can be seen as a rough approximation of scope and is largely based of estree's BlockStatement.
 */

/**
 * scopeVariables help to transform the AST tree from acorn into the scope tree.
 * It returns the new root of the scope tree.
 * Although it is a long function, the work done is fairly simple.
 * First, we get the estree nodes that are in the current es.BlockStatement/es.Program
 * We transform the current Program/BlockStatement into a BlockFrame and all its relevant children into
 * DefinitionNodes where applicable.
 * Then recursively call this on the child BlockStatements to generate the tree.
 */
export function scopeVariables(
  program: es.Program | es.BlockStatement,
  enclosingLoc?: es.SourceLocation | null,
): BlockFrame {
  // If program is undefined due to parsing error, throw an error
  if (program === undefined) {
    throw new Error('Program to scope was undefined');
  }

  const block: BlockFrame = {
    type: 'BlockFrame',
    loc: program.loc,
    // By default, set enclosingLoc to be the same as loc
    enclosingLoc: enclosingLoc === undefined ? program.loc : enclosingLoc,
    children: [],
  };

  if (program.body == null) {
    return block;
  }

  const definitionStatements = getDefinitionStatements(program.body);
  const blockStatements = getBlockStatements(program.body);
  const forStatements = getForStatements(program.body);
  const ifStatements = getIfStatements(program.body);
  const whileStatements = getWhileStatements(program.body);
  const variableStatements = definitionStatements.filter(statement =>
    isVariableDeclaration(statement),
  );

  const arrowFunctions: es.ArrowFunctionExpression[] = [];
  simple(program, {
    ArrowFunctionExpression(node: es.ArrowFunctionExpression) {
      if (node.loc != null) {
        arrowFunctions.push(node);
      }
    },
  });

  const ifStatementNodes = scopeIfStatements(ifStatements);
  const whileStatementNodes = scopeWhileStatements(whileStatements);
  const forStatementNodes = forStatements.map(statement => scopeForStatement(statement));

  const functionDeclarations = definitionStatements
    .filter(statement => !isVariableDeclaration(statement))
    .map((statement: es.FunctionDeclaration) => scopeFunctionDeclaration(statement));
  const functionDefinitionNodes = functionDeclarations.map(declaration => declaration.definition);
  const functionBodyNodes = functionDeclarations.map(declaration => declaration.body);

  const variableDefinitionNodes = variableStatements.map(statement =>
    scopeVariableDeclaration(statement),
  );
  const blockNodes = blockStatements.map(statement => scopeVariables(statement));
  let arrowFunctionNodes = arrowFunctions.map(statement => scopeArrowFunction(statement));
  // Arrow functions are found via parsing the global ast tree. However, we only want
  // the arrow functions which are not part of any child block at any point in time
  // Hence, the arrowFunctionNodes are the arrow functions which are declared in this block's scope
  // Without locations there are no arrow functions, as only those with a location were collected.
  if (block.enclosingLoc) {
    arrowFunctionNodes = getBlockFramesInCurrentBlockFrame(arrowFunctionNodes, block.enclosingLoc, [
      ...blockNodes,
      ...forStatementNodes,
      ...whileStatementNodes,
      ...ifStatementNodes,
      ...functionBodyNodes,
      ...arrowFunctionNodes,
    ]);
  }

  block.children = [
    ...variableDefinitionNodes,
    ...functionDefinitionNodes,
    ...functionBodyNodes,
    ...arrowFunctionNodes,
    ...ifStatementNodes,
    ...whileStatementNodes,
    ...forStatementNodes,
    ...blockNodes,
  ];
  block.children.sort(sortByLoc);

  return block;
}

export function scopeVariableDeclaration(node: es.VariableDeclaration): DefinitionNode {
  const { id } = node.declarations[0];
  return {
    // Source has no destructuring, but the code is parsed tolerantly.
    name: id.type === 'Identifier' ? id.name : '',
    type: 'DefinitionNode',
    // Assume that only one variable can be declared per line
    loc: id.loc,
  };
}

// Source has only plain names, but the code is parsed tolerantly.
function scopeNames(patterns: es.Pattern[]): DefinitionNode[] {
  return patterns
    .filter(pattern => pattern.type === 'Identifier')
    .map(({ name, loc }) => ({ name, type: 'DefinitionNode', loc }));
}

// The tolerant parser lets the body of an `if`, `while` or `for` be any statement.
function asBlock(statement: es.Statement): es.BlockStatement {
  return statement.type === 'BlockStatement'
    ? statement
    : { type: 'BlockStatement', loc: statement.loc, body: [statement] };
}

/**
 * Scoping function declarations is a bit unlike the way we deal with the rest of the block scopes.
 * Normally, if there are any definitions locally scoped to the block, we put those DefinitionNodes
 * within the block frame. However, for function definition names (not parameters), we do not put them
 * inside the BlockFrame of the function, as function definition names should be visible in the parent scope
 * Thus, despite the node's loc property being within the BlockFrame's enclosingLoc, ]
 * we treat it as if it is not in there.
 */
function scopeFunctionDeclaration(node: es.FunctionDeclaration): {
  definition: DefinitionNode;
  body: BlockFrame;
} {
  assert(
    !!node.id,
    'Encountered a FunctionDeclaration node without an identifier. This should have been caught when parsing.',
  );

  const definition = {
    name: node.id.name,
    type: 'DefinitionNode',
    loc: node.id.loc,
  };
  const parameters = scopeNames(node.params);
  // node.loc refers to the loc of the entire function definition, not just its body
  const body = scopeVariables(node.body, node.loc);

  body.children = [...parameters, ...body.children];
  // Treat function parameters as definitions in the function body, since their scope is limited to the body.
  return { definition, body };
}

function scopeArrowFunction(node: es.ArrowFunctionExpression): BlockFrame {
  const params = scopeNames(node.params);
  // arrowFunctionBodies may not contain curly braces on the RHS of the arrow
  // For ease of processing, we treat the code on the RHS as a single expression being enclosed in {}
  // eg. map(x => x + 1) becomes map(x => {x + 1}) in the scopedVariableTree
  const body =
    node.body.type === 'BlockStatement'
      ? scopeVariables(node.body, node.loc)
      : scopeVariables(
          {
            type: 'BlockStatement',
            loc: node.body.loc,
            body: [{ type: 'ExpressionStatement', expression: node.body }],
          },
          node.loc,
        );
  // Treat function parameters as definitions in the function body, since their scope is limited to the body.
  body.children = [...params, ...body.children];
  return body;
}

function scopeIfStatements(nodes: es.IfStatement[]): BlockFrame[] {
  const nestedBlocks = nodes.map(node => scopeIfStatement(node));
  return nestedBlocks.reduce((x, y) => [...x, ...y], []);
}

function scopeIfStatement(node: es.IfStatement): BlockFrame[] {
  const consequent = scopeVariables(asBlock(node.consequent));
  if (node.alternate == null) {
    return [consequent];
  }
  return node.alternate.type === 'IfStatement'
    ? [consequent, ...scopeIfStatement(node.alternate)]
    : [consequent, scopeVariables(asBlock(node.alternate))];
}

function scopeWhileStatements(nodes: es.WhileStatement[]): BlockFrame[] {
  return nodes.map(node => scopeVariables(asBlock(node.body)));
}

// For statements may declare new variables whose scope is limited to the loop body
function scopeForStatement(node: es.ForStatement): BlockFrame {
  const declarations = node.init?.type === 'VariableDeclaration' ? node.init.declarations : [];
  const variables = scopeNames(declarations.map(declaration => declaration.id));
  const block = scopeVariables(asBlock(node.body), node.loc);
  // Any variable declared at the start of the for loop is inserted into the body
  // since its scope is limited to the body
  block.children = [...variables, ...block.children];
  return block;
}

/** The for statement whose initialiser declares the name at `definitionLocation`, if any: its range. */
function getLoopHeaderScope(
  program: es.Program,
  definitionLocation: es.SourceLocation,
): es.SourceLocation | undefined {
  let scope: es.SourceLocation | undefined;
  simple(program, {
    ForStatement(node: es.ForStatement) {
      const init = node.init?.loc;
      if (
        init &&
        node.loc &&
        isInLoc(definitionLocation.start.line, definitionLocation.start.column, init)
      ) {
        scope = node.loc;
      }
    },
  });
  return scope;
}

/*
This function finds the list of location ranges
where a given identifier is in scope.
 */
export function getScopeHelper(
  definitionLocation: es.SourceLocation,
  program: es.Program,
  target: string,
): es.SourceLocation[] {
  const lookupTree = scopeVariables(program);

  // Find closest ancestor of node.
  const block = getBlockFromLoc(definitionLocation, lookupTree);
  // A variable declared by a for loop is in scope in all of it, the condition and the update as
  // well as the body; the block that the analysis has for the loop is only its body.
  const parentRange = getLoopHeaderScope(program, definitionLocation) ?? block.loc;

  // Recurse on the children to find other
  // definitions of the same identifier
  const childBlocks = block.children.filter(isBlockFrame);
  const childBlocksWithDefinitions = childBlocks
    .map(child => getChildBlocksWithDefinitions(child, target))
    .reduce((x, y) => [...x, ...y], []);

  const rangesToExclude = childBlocksWithDefinitions.map(b => b.enclosingLoc).filter(notEmpty);
  assert(parentRange != null, 'The scope of a definition has no location');

  if (rangesToExclude.length === 0) {
    return [parentRange];
  }

  // What is left of the parent's range between the excluded ones.
  const starts = [parentRange.start, ...rangesToExclude.map(range => range.end)];
  const ends = [...rangesToExclude.map(range => range.start), parentRange.end];
  return starts.map((start, i) => ({ start, end: ends[i] }));
}

// Returns a list of the definitions of the
// given identifier in block
function getChildBlocksWithDefinitions(block: BlockFrame, target: string): BlockFrame[] {
  const definitionNodes = block.children
    .filter(isDefinitionNode)
    .filter(node => node.name === target);

  if (definitionNodes.length !== 0) {
    return [block];
  }

  const childBlocks = block.children.filter(isBlockFrame);
  const childBlocksWithDefinitions = childBlocks.map(child =>
    getChildBlocksWithDefinitions(child, target),
  );

  return childBlocksWithDefinitions.reduce((x, y) => [...x, ...y], []);
}

/**
 * Gets all instances of a variable being used in the child scope.
 * Given the definition location on the variable, get the BlockFrame it resides in.
 * Then, run depth first search from that BlockFrame.
 * This DFS terminates when there are no child blocks within that block,
 * or if the variable name has been redeclared. This means that is of a different scope
 * and the function will terminate there.
 */
export function getAllOccurrencesInScopeHelper(
  definitionLocation: es.SourceLocation,
  program: es.Program,
  target: string,
): es.SourceLocation[] {
  const lookupTree = scopeVariables(program);
  // Find closest declaration of node.
  const block = getBlockFromLoc(definitionLocation, lookupTree);
  const identifiers = getAllIdentifiers(program, target);
  // Recurse on the children
  const nestedBlocks = block.children.filter(isBlockFrame);
  const occurences = getNodeLocsInCurrentBlockFrame(
    identifiers,
    enclosingLocOf(block),
    nestedBlocks,
  );
  const occurencesInChildScopes = nestedBlocks.map(child =>
    getAllOccurencesInChildScopes(target, child, identifiers),
  );
  return [...occurences, ...occurencesInChildScopes.reduce((x, y) => [...x, ...y], [])];
}

function getAllOccurencesInChildScopes(
  target: string,
  block: BlockFrame,
  identifiers: es.Identifier[],
): es.SourceLocation[] {
  // First we check if there's a redeclaration of the target in the current scope
  // If there is, return empty array because there's a new scope for the name in this node
  // and all subsequent child nodes
  const definitionNodes = block.children
    .filter(isDefinitionNode)
    .filter(node => node.name === target);
  if (definitionNodes.length !== 0) {
    return [];
  }

  // Only get identifiers that are not in another nested block
  const nestedBlocks = block.children.filter(isBlockFrame);
  const occurences = getNodeLocsInCurrentBlockFrame(
    identifiers,
    enclosingLocOf(block),
    nestedBlocks,
  );
  const occurencesInChildScopes = nestedBlocks.map(child =>
    getAllOccurencesInChildScopes(target, child, identifiers),
  );
  return [...occurences, ...occurencesInChildScopes.reduce((x, y) => [...x, ...y], [])];
}

// Gets the enclosing block of a node.
export function getBlockFromLoc(loc: es.SourceLocation, block: BlockFrame): BlockFrame {
  const childContaining = (frame: BlockFrame) =>
    frame.children
      .filter(isBlockFrame)
      .find(node => node.enclosingLoc != null && isPartOf(loc, node.enclosingLoc));

  let parent: BlockFrame | null = null;
  for (let child = childContaining(block); child; child = childContaining(block)) {
    parent = block;
    block = child;
  }
  // We check if the parent block contains the target loc.
  // This deals with the edge case of function definitions, as it is within the enclosing loc of the function
  // But has scope outside of it, as its definition belongs to the outer scope
  if (
    parent != null &&
    parent.children
      .filter(isDefinitionNode)
      .some(node => node.loc != null && areLocsEqual(node.loc, loc))
  ) {
    return parent;
  }
  return block;
}

// Adapted from src/transpiler.ts L345
// acorn-walk does not return all identifiers, so this is a workaround
export function getAllIdentifiers(program: es.Program, target: string): es.Identifier[] {
  const identifiers: es.Identifier[] = [];

  simple(program, {
    Identifier(node: es.Identifier) {
      if (notEmpty(node.loc) && node.name === target) {
        identifiers.push(node);
      }
    },
    Pattern(node: es.Pattern) {
      if (node.type === 'Identifier') {
        if (node.name === target) {
          identifiers.push(node);
        }
      } else if (node.type === 'MemberExpression') {
        if (node.object.type === 'Identifier') {
          if (node.object.name === target) {
            identifiers.push(node.object);
          }
        }
      }
    },
  });

  return identifiers;
}

// Helper functions to filter nodes
function getBlockStatements(nodes: (es.Statement | es.ModuleDeclaration)[]): es.BlockStatement[] {
  return nodes.filter(statement => statement.type === 'BlockStatement');
}

function getDefinitionStatements(
  nodes: (es.Statement | es.ModuleDeclaration)[],
): (es.FunctionDeclaration | es.VariableDeclaration)[] {
  return nodes.filter(
    statement =>
      statement.type === 'FunctionDeclaration' || statement.type === 'VariableDeclaration',
  );
}

function getIfStatements(nodes: (es.Statement | es.ModuleDeclaration)[]): es.IfStatement[] {
  return nodes.filter(statement => statement.type === 'IfStatement');
}

function getForStatements(nodes: (es.Statement | es.ModuleDeclaration)[]): es.ForStatement[] {
  return nodes.filter(statement => statement.type === 'ForStatement');
}

function getWhileStatements(nodes: (es.Statement | es.ModuleDeclaration)[]): es.WhileStatement[] {
  return nodes.filter(statement => statement.type === 'WhileStatement');
}

// Type Guards
function isVariableDeclaration(
  statement: es.VariableDeclaration | es.FunctionDeclaration,
): statement is es.VariableDeclaration {
  return statement.type === 'VariableDeclaration';
}

function enclosingLocOf(block: BlockFrame): es.SourceLocation {
  assert(block.enclosingLoc != null, 'The analysis needs a program parsed with locations');
  return block.enclosingLoc;
}

function isBlockFrame(node: DefinitionNode | BlockFrame): node is BlockFrame {
  return node.type === 'BlockFrame';
}

function isDefinitionNode(node: DefinitionNode | BlockFrame): node is DefinitionNode {
  return node.type === 'DefinitionNode';
}

function notEmpty<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

// Helper functions
// sortByLoc is a comparator function that sorts the nodes by their row and column.
function sortByLoc(x: DefinitionNode | BlockFrame, y: DefinitionNode | BlockFrame): number {
  if (x.loc == null && y.loc == null) {
    return 0;
  } else if (x.loc == null) {
    return -1;
  } else if (y.loc == null) {
    return 1;
  }

  if (x.loc.start.line > y.loc.start.line) {
    return 1;
  } else if (x.loc.start.line < y.loc.start.line) {
    return -1;
  } else {
    return x.loc.start.column - y.loc.start.column;
  }
}

// This checks if a node is part of another node via its loc/enclosingLoc property.
function isPartOf(curr: es.SourceLocation, enclosing: es.SourceLocation): boolean {
  return (
    isInLoc(curr.start.line, curr.start.column, enclosing) &&
    isInLoc(curr.end.line, curr.end.column, enclosing)
  );
}

// Returns all nodes that are not part of any child BlockFrame.
// ie direct children of the current BlockFrame
export function getNodeLocsInCurrentBlockFrame<E extends Node>(
  nodes: E[],
  currentLoc: es.SourceLocation,
  blocks: BlockFrame[],
): es.SourceLocation[] {
  const filteredLocs: es.SourceLocation[] = nodes
    .map(node => node.loc)
    .filter(notEmpty)
    .filter(loc => isPartOf(loc, currentLoc));
  return filteredLocs.filter(
    loc =>
      !blocks
        .map(block => block.enclosingLoc)
        .filter(notEmpty)
        .map(blockLoc => isPartOf(loc, blockLoc))
        .some(el => el === true),
  );
}

/**
 * Returns all BlockFrames that are a direct child of the parent BlockFrame
 * This helps us weed out the nested BlockFrames, which would affect the accuracy of the
 * refactoring.
 */
export function getBlockFramesInCurrentBlockFrame(
  nodes: BlockFrame[],
  currentLoc: es.SourceLocation,
  blocks: BlockFrame[],
): BlockFrame[] {
  // A node may be one of `blocks` itself. Another block at the very same location holds it too: that
  // is the block that stands for an unbraced body.
  return nodes.filter(node => {
    const { enclosingLoc } = node;
    return (
      enclosingLoc != null &&
      isPartOf(enclosingLoc, currentLoc) &&
      !blocks.some(
        block =>
          block !== node &&
          block.enclosingLoc != null &&
          isPartOf(enclosingLoc, block.enclosingLoc),
      )
    );
  });
}

function areLocsEqual(loc1: es.SourceLocation, loc2: es.SourceLocation): boolean {
  return (
    loc1.start.line === loc2.start.line &&
    loc1.start.column === loc2.start.column &&
    loc1.end.line === loc2.end.line &&
    loc1.end.column === loc2.end.column
  );
}
