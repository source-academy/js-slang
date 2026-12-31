import { generate } from 'astring';
import type es from 'estree';
import cloneDeep from 'lodash/cloneDeep';
import { type RawSourceMap, SourceMapGenerator } from 'source-map';
import { NATIVE_STORAGE_ID, UNKNOWN_LOCATION } from '../constants';
import { Chapter } from '../langs';
import type { Context, NativeStorage, Node } from '../types';
import * as create from '../utils/ast/astCreator';
import {
  filterImportDeclarations,
  getImportedName,
  getSourceVariableDeclaration,
} from '../utils/ast/helpers';
import assert from '../utils/assert';
import { isNamespaceSpecifier, isVariableDeclaration } from '../utils/ast/typeGuards';
import { recursive, simple } from '../utils/ast/walkers';
import {
  getFunctionDeclarationNamesInProgram,
  getIdentifiersInNativeStorage,
  getIdentifiersInProgram,
  getNativeIds,
  getUniqueId,
  type NativeIds,
} from '../utils/uniqueIds';
import { checkForUndefinedVariables } from '../validator/validator';

export function transformImportDeclarations(
  program: es.Program,
  moduleExpr: es.Expression,
): [es.VariableDeclaration[], Exclude<es.Program['body'][0], es.ImportDeclaration>[]] {
  const [importNodes, otherNodes] = filterImportDeclarations(program);
  const declNodes = importNodes.flatMap((moduleName, nodes) => {
    const expr = create.memberExpression(moduleExpr, moduleName);

    return nodes.flatMap(({ specifiers }) =>
      specifiers.map(spec =>
        create.constantDeclaration(
          spec.local.name,
          isNamespaceSpecifier(spec) ? expr : create.memberExpression(expr, getImportedName(spec)),
        ),
      ),
    );
  });

  return [declNodes, otherNodes];
}

/**
 * True iff `program` imports at least one module: the signal `transpile` uses to decide whether this chunk needs dual
 * (async) compilation. A chunk with no imports of its own can still reach a module binding imported by an earlier
 * REPL chunk; the caller handles that case (see `SourceEvaluator`'s `hasEverLoadedAModule`), as this function only
 * looks at `program`'s own body.
 */
export function hasImports(program: es.Program): boolean {
  return program.body.some(node => node.type === 'ImportDeclaration');
}

export function getGloballyDeclaredIdentifiers(program: es.Program): string[] {
  return program.body.filter(isVariableDeclaration).map(decl => {
    const {
      id: { name },
    } = getSourceVariableDeclaration(decl);
    return name;
  });
}

export function getBuiltins(nativeStorage: NativeStorage): es.Statement[] {
  const builtinsStatements: es.Statement[] = [];
  nativeStorage.builtins.forEach((_unused, name: string) => {
    builtinsStatements.push(
      create.constantDeclaration(
        name,
        create.callExpression(
          create.memberExpression(
            create.memberExpression(create.identifier(NATIVE_STORAGE_ID), 'builtins'),
            'get',
          ),
          [create.literal(name)],
        ),
      ),
    );
  });

  return builtinsStatements;
}

export function evallerReplacer(
  nativeStorageId: NativeIds['native'],
  usedIdentifiers: Set<string>,
): es.ExpressionStatement {
  const arg = create.identifier(getUniqueId(usedIdentifiers, 'program'));
  return create.expressionStatement(
    create.assignmentExpression(
      create.memberExpression(nativeStorageId, 'evaller'),
      create.arrowFunctionExpression(
        [arg],
        create.callExpression(create.identifier('eval'), [arg]),
      ),
    ),
  );
}

// estree also allows `super` or a private name in these places, but Source has no classes.
function asExpression(node: es.Expression | es.Super | es.PrivateIdentifier): es.Expression {
  assert(node.type !== 'Super' && node.type !== 'PrivateIdentifier', 'Source has no classes');
  return node;
}

function generateFunctionsToStringMap(program: es.Program) {
  const map: Map<Node, string> = new Map();
  simple(program, {
    ArrowFunctionExpression(node: es.ArrowFunctionExpression) {
      map.set(node, generate(node));
    },
    FunctionDeclaration(node: es.FunctionDeclaration) {
      map.set(node, generate(node));
    },
  });
  return map;
}

function transformFunctionDeclarationsToArrowFunctions(
  program: es.Program,
  functionsToStringMap: Map<Node, string>,
) {
  simple(program, {
    FunctionDeclaration(node: es.FunctionDeclaration) {
      const { id, params, body, loc } = node;
      const asArrowFunction = create.blockArrowFunction(params, body, loc);
      functionsToStringMap.set(asArrowFunction, functionsToStringMap.get(node)!);
      // In place, as the parent refers to this object.
      const declaration: es.VariableDeclaration = {
        type: 'VariableDeclaration',
        kind: 'const',
        declarations: [{ type: 'VariableDeclarator', id, init: asArrowFunction }],
      };
      Object.assign(node, declaration);
    },
  });
}

/**
 * Transforms all arrow functions
 * (arg1, arg2, ...) => { statement1; statement2; return statement3; }
 *
 * to
 *
 * <NATIVE STORAGE>.operators.wrap((arg1, arg2, ...) => {
 *   statement1;statement2;return statement3;
 * })
 *
 * to allow for iterative processes to take place
 */

function wrapArrowFunctionsToAllowNormalCallsAndNiceToString(
  program: es.Program,
  functionsToStringMap: Map<Node, string>,
  globalIds: NativeIds,
  isPrelude: boolean,
) {
  simple(program, {
    ArrowFunctionExpression(node: es.ArrowFunctionExpression) {
      const hasRestElement = node.params[node.params.length - 1]?.type === 'RestElement';
      const optionalParams = node.params.filter(x => x.type === 'AssignmentPattern');

      // Undefined means a thunk.
      if (functionsToStringMap.get(node)! !== undefined) {
        create.mutateToCallExpression(node, globalIds.wrap, [
          { ...node },
          create.literal(hasRestElement || optionalParams.length),
          create.identifier('undefined'),
          create.literal(functionsToStringMap.get(node)!),
          create.literal(isPrelude ? 'prelude' : null),
        ]);
      }
    },
  });
}

/**
 * Marks every arrow function in the program `async`, in dual/async mode only. By now every function value is an
 * `ArrowFunctionExpression` (`transformFunctionDeclarationsToArrowFunctions` converted the declarations), so one pass
 * covers both.
 *
 * `async` is required for a function's body to contain the `await` calls `transformCallExpressionsToCheckIfFunction`
 * inserts. Must run before `wrapArrowFunctionsToAllowNormalCallsAndNiceToString`, whose `{ ...node }` shallow copy
 * needs `.async` already set.
 */
function markArrowFunctionsAsync(program: es.Program) {
  simple(program, {
    ArrowFunctionExpression(node: es.ArrowFunctionExpression) {
      node.async = true;
    },
  });
}

/**
 * Transforms all return statements (including expression arrow functions) to return an intermediate value
 * return nonFnCall + 1;
 *  =>
 * return {isTail: false, value: nonFnCall + 1};
 *
 * return fnCall(arg1, arg2);
 * => return {isTail: true, function: fnCall, arguments: [arg1, arg2]}
 *
 * conditional and logical expressions will be recursively looped through as well
 */
function transformReturnStatementsToAllowProperTailCalls(program: es.Program) {
  function transformLogicalExpression(expression: es.Expression): es.Expression {
    switch (expression.type) {
      case 'LogicalExpression':
        return create.logicalExpression(
          expression.operator,
          expression.left,
          transformLogicalExpression(expression.right),
          expression.loc,
        );
      case 'ConditionalExpression':
        return create.conditionalExpression(
          expression.test,
          transformLogicalExpression(expression.consequent),
          transformLogicalExpression(expression.alternate),
          expression.loc,
        );
      case 'CallExpression':
        const { line, column } = (expression.loc ?? UNKNOWN_LOCATION).start;
        const source = expression.loc?.source ?? null;
        const functionName =
          expression.callee.type === 'Identifier' ? expression.callee.name : '<anonymous>';

        const args = expression.arguments;

        return create.objectExpression([
          create.property('isTail', create.literal(true)),
          create.property('function', asExpression(expression.callee)),
          create.property('functionName', create.literal(functionName)),
          create.property('arguments', create.arrayExpression(args)),
          create.property('line', create.literal(line)),
          create.property('column', create.literal(column)),
          create.property('source', create.literal(source)),
        ]);
      default:
        return create.objectExpression([
          create.property('isTail', create.literal(false)),
          create.property('value', expression),
        ]);
    }
  }

  simple(program, {
    ReturnStatement(node: es.ReturnStatement) {
      node.argument = transformLogicalExpression(node.argument!);
    },
    ArrowFunctionExpression(node: es.ArrowFunctionExpression) {
      if (node.body.type !== 'BlockStatement') {
        node.body = transformLogicalExpression(node.body);
      }
    },
  });
}

/**
 * Wraps every call in the program through {@link callIfFuncAndRightArgs} for argument checking and the proper-tail-call
 * trampoline.
 *
 * With `isAsync` the callee is `callIfFuncAndRightArgsAsync` and the call is wrapped in an `await`
 * (`mutateToAwaitCallExpression`): the callee may be a Conductor module closure, which crosses the boundary as an
 * `ExternCallable` and so always returns a Promise, whether or not that call actually suspends.
 */
function transformCallExpressionsToCheckIfFunction(
  program: es.Program,
  globalIds: NativeIds,
  isAsync: boolean,
) {
  simple(program, {
    CallExpression(node: es.CallExpression) {
      const { line, column } = (node.loc ?? UNKNOWN_LOCATION).start;
      const source = node.loc?.source ?? null;
      const args = node.arguments;

      const wrappedArgs = [
        asExpression(node.callee),
        create.literal(line),
        create.literal(column),
        create.literal(source),
        globalIds.native,
        ...args,
      ];

      if (isAsync) {
        create.mutateToAwaitCallExpression(
          node,
          globalIds.callIfFuncAndRightArgsAsync,
          wrappedArgs,
        );
      } else {
        create.mutateToCallExpression(node, globalIds.callIfFuncAndRightArgs, wrappedArgs);
      }
    },
  });
}

function transformSomeExpressionsToCheckIfBoolean(program: es.Program, globalIds: NativeIds) {
  function transform(
    node:
      | es.IfStatement
      | es.ConditionalExpression
      | es.LogicalExpression
      | es.ForStatement
      | es.WhileStatement,
  ) {
    const { line, column } = (node.loc ?? UNKNOWN_LOCATION).start;
    const source = node.loc?.source ?? null;
    const check = (value: es.Expression) =>
      create.callExpression(globalIds.boolOrErr, [
        value,
        create.literal(line),
        create.literal(column),
        create.literal(source),
      ]);

    if (node.type === 'LogicalExpression') {
      node.left = check(node.left);
    } else if (node.test) {
      // Only a `for` can be without a test, and Source requires one.
      node.test = check(node.test);
    }
  }

  simple(program, {
    IfStatement: transform,
    ConditionalExpression: transform,
    LogicalExpression: transform,
    ForStatement: transform,
    WhileStatement: transform,
  });
}

function transformUnaryAndBinaryOperationsToFunctionCalls(
  program: es.Program,
  globalIds: NativeIds,
  chapter: Chapter,
) {
  simple(program, {
    BinaryExpression(node: es.BinaryExpression) {
      const { line, column } = (node.loc ?? UNKNOWN_LOCATION).start;
      const source = node.loc?.source ?? null;
      const { operator, left, right } = node;
      create.mutateToCallExpression(node, globalIds.binaryOp, [
        create.literal(operator),
        create.literal(chapter),
        asExpression(left),
        right,
        create.literal(line),
        create.literal(column),
        create.literal(source),
      ]);
    },
    UnaryExpression(node: es.UnaryExpression) {
      const { line, column } = (node.loc ?? UNKNOWN_LOCATION).start;
      const source = node.loc?.source ?? null;
      const { operator, argument } = node;
      create.mutateToCallExpression(node, globalIds.unaryOp, [
        create.literal(operator),
        argument,
        create.literal(line),
        create.literal(column),
        create.literal(source),
      ]);
    },
  });
}

function getComputedProperty({ computed, property }: es.MemberExpression): es.Expression {
  if (computed) return asExpression(property);
  assert(property.type === 'Identifier', 'A property that is not computed must be a name');
  return create.literal(property.name);
}

function transformPropertyAssignment(program: es.Program, globalIds: NativeIds) {
  simple(program, {
    AssignmentExpression(node: es.AssignmentExpression) {
      if (node.left.type === 'MemberExpression') {
        const { object, loc } = node.left;
        const { line, column } = (loc ?? UNKNOWN_LOCATION).start;
        const source = loc?.source ?? null;
        create.mutateToCallExpression(node, globalIds.setProp, [
          asExpression(object),
          getComputedProperty(node.left),
          node.right,
          create.literal(line),
          create.literal(column),
          create.literal(source),
        ]);
      }
    },
  });
}

function transformPropertyAccess(program: es.Program, globalIds: NativeIds) {
  simple(program, {
    MemberExpression(node: es.MemberExpression) {
      const { object, loc } = node;
      const property = getComputedProperty(node);
      const { line, column } = (loc ?? UNKNOWN_LOCATION).start;
      const source = loc?.source ?? null;

      create.mutateToCallExpression(node, globalIds.getProp, [
        asExpression(object),
        property,
        create.literal(line),
        create.literal(column),
        create.literal(source),
      ]);
    },
  });
}

function wrapWithBuiltins(statements: es.Statement[], nativeStorage: NativeStorage) {
  return create.blockStatement([...getBuiltins(nativeStorage), create.blockStatement(statements)]);
}

function getDeclarationsToAccessTranspilerInternals(
  globalIds: NativeIds,
): es.VariableDeclaration[] {
  return Object.entries(globalIds).map(([key, { name }]) => {
    let value: es.Expression;
    if (key === 'native') {
      value = create.identifier(NATIVE_STORAGE_ID);
    } else if (key === 'globals') {
      value = create.memberExpression(globalIds.native, 'globals');
    } else {
      value = create.callExpression(
        create.memberExpression(create.memberExpression(globalIds.native, 'operators'), 'get'),
        [create.literal(key)],
      );
    }
    return create.constantDeclaration(name, value);
  });
}

export type TranspiledResult = {
  transpiled: string;
  sourceMapJson?: RawSourceMap;
  /** The code evaluates to a promise of `{ value }`, where `value` is that of the program. */
  isAsync?: boolean;
};

/**
 * Dual/async mode cannot rely on `eval()`'s completion-value tracking, which the sync path uses to get the value of the
 * program: the program runs inside an `async` IIFE (see `transpileToSource`), whose completion is an ordinary function
 * return. This reproduces eval's propagation by hand for the statement shapes Source allows in a final position:
 * `ExpressionStatement` assigns into `resultId`, and `IfStatement`, `ForStatement` and `WhileStatement` each reset
 * `resultId` to `undefined` immediately before themselves, then recurse into the branch or body that runs (Source
 * requires braces on `if`, so a branch is always a `BlockStatement`).
 *
 * The reset is needed because, per spec, `if (true) { let y = 10; }` completes with `undefined`, not with whatever ran
 * before the `if`, while a bare `let y = 10;` outside any `if` does carry the previous value. A loop's reset also gives
 * "last iteration's last value", since the rewritten body keeps assigning into the same `resultId`. Every other
 * statement type (`VariableDeclaration`, `FunctionDeclaration`, an import) has an empty completion, is never reset, and
 * so carries the previous value through when it is last in a plain list.
 *
 * Checked against plain `eval()` on every construct Source allows in final position, including the two cases naive
 * reasoning gets wrong (see the test suite): a zero-iteration loop, and a taken `if` branch ending in a bare
 * declaration.
 */
export function transformStatementsToTrackCompletionValue(
  statements: es.Statement[],
  resultId: es.Identifier,
): es.Statement[] {
  const assignResult = (expr: es.Expression) =>
    create.expressionStatement(create.assignmentExpression(resultId, expr));
  const resetResult = () => assignResult(create.identifier('undefined'));

  const transformBranch = (stmt: es.Statement): es.Statement =>
    stmt.type === 'BlockStatement'
      ? create.blockStatement(
          transformStatementsToTrackCompletionValue(stmt.body, resultId),
          stmt.loc,
        )
      : transformOne(stmt);

  function transformOne(stmt: es.Statement): es.Statement {
    switch (stmt.type) {
      case 'ExpressionStatement':
        return assignResult(stmt.expression);
      case 'IfStatement':
        // Reset first, not merely leave `resultId` alone: see this function's doc comment for why.
        return create.blockStatement([
          resetResult(),
          {
            ...stmt,
            consequent: transformBranch(stmt.consequent),
            alternate: stmt.alternate ? transformBranch(stmt.alternate) : stmt.alternate,
          },
        ]);
      case 'ForStatement':
      case 'WhileStatement':
        return create.blockStatement(
          [resetResult(), { ...stmt, body: transformBranch(stmt.body) }],
          stmt.loc,
        );
      default:
        return stmt;
    }
  }

  return statements.map(transformOne);
}

function transpileToSource(
  originalProgram: es.Program,
  context: Context,
  skipUndefined: boolean,
  isPrelude: boolean,
  isAsync: boolean,
): TranspiledResult {
  if (originalProgram.body.length === 0) {
    return { transpiled: '' };
  }

  const program = cloneDeep(originalProgram);

  const usedIdentifiers = new Set<string>([
    ...getIdentifiersInProgram(program),
    ...getIdentifiersInNativeStorage(context.nativeStorage),
  ]);
  const globalIds = getNativeIds(program, usedIdentifiers);

  const functionsToStringMap = generateFunctionsToStringMap(program);

  transformReturnStatementsToAllowProperTailCalls(program);
  transformCallExpressionsToCheckIfFunction(program, globalIds, isAsync);
  transformUnaryAndBinaryOperationsToFunctionCalls(program, globalIds, context.chapter);
  transformSomeExpressionsToCheckIfBoolean(program, globalIds);
  transformPropertyAssignment(program, globalIds);
  transformPropertyAccess(program, globalIds);
  checkForUndefinedVariables(program, context, globalIds, skipUndefined);
  transformFunctionDeclarationsToArrowFunctions(program, functionsToStringMap);
  if (isAsync) {
    // Every user function must be able to contain the `await` calls inserted above, and must be marked before
    // wrapArrowFunctionsToAllowNormalCallsAndNiceToString shallow-copies each arrow.
    markArrowFunctionsAsync(program);
  }
  wrapArrowFunctionsToAllowNormalCallsAndNiceToString(
    program,
    functionsToStringMap,
    globalIds,
    isPrelude,
  );

  const [importNodes, otherNodes] = transformImportDeclarations(
    program,
    create.memberExpression(globalIds.native, 'loadedModules'),
  );

  program.body = [...importNodes, ...otherNodes];

  // Must run on the still-flat statement list, as in sync mode: it seeds the tracking of names already declared by
  // earlier chunks. Async mode still populates it even though a name an async-mode chunk itself declares does not
  // survive into a later chunk (a known gap; see the module design doc), so do not skip this call.
  getGloballyDeclaredIdentifiers(program).forEach(id =>
    context.nativeStorage.previousProgramsIdentifiers.add(id),
  );

  // In async mode the import bindings stay outside the completion-value IIFE below. An import binding is a plain
  // property read (`native.loadedModules.foo.bar`) that needs no `await`, since its module was loaded before this chunk
  // was transpiled, and a later chunk's separate `eval()` cannot see into the IIFE's function scope (see
  // `SourceEvaluator`'s `hasEverLoadedAModule`). Keeping them in the outer, eval-chainable scope that sync mode uses
  // lets a later chunk with no import of its own still use an earlier chunk's import.
  //
  // The prelude is treated the same way. Its top-level statements are plain function declarations that never need
  // `await` at the top level (only calls inside the function bodies do, and marking those functions `async` makes that
  // legal), while wrapping it would make `map`, `filter`, ... invisible to every later chunk. A user chunk's own
  // declarations accept that limitation; the prelude's cannot.
  // The preprocessor has removed the exports, so what is not an import is a statement.
  const otherStatements = otherNodes as es.Statement[];
  const lastStatements =
    isAsync && !isPrelude
      ? [buildAsyncCompletionValueIIFE(otherStatements, usedIdentifiers)]
      : otherStatements;

  const newStatements = [
    ...getDeclarationsToAccessTranspilerInternals(globalIds),
    evallerReplacer(globalIds.native, usedIdentifiers),
    create.expressionStatement(create.identifier('undefined')),
    ...importNodes,
    ...lastStatements,
  ];

  program.body =
    context.nativeStorage.evaller === null
      ? [wrapWithBuiltins(newStatements, context.nativeStorage)]
      : [create.blockStatement(newStatements)];

  const map = new SourceMapGenerator({ file: 'source' });
  const transpiled = generate(program, { sourceMap: map });
  const sourceMapJson = map.toJSON();
  return { transpiled, sourceMapJson };
}

/**
 * Wraps a dual-mode chunk's own non-import statements in `(async () => { ...; return __result__; })()`, the only way
 * for the chunk's `await` calls to be legal (see `transformStatementsToTrackCompletionValue` for how the returned value
 * is computed). Import bindings are deliberately not passed to this function: `transpileToSource` keeps them outside it,
 * in the outer scope that sync mode uses (see `SourceEvaluator`'s `hasEverLoadedAModule`).
 *
 * The program's value is then the value of the one resulting ExpressionStatement, a call to this IIFE, which the
 * unmodified `eval()`/`nativeStorage.evaller` completion-value tracking (see `evallerReplacer`) reports correctly:
 * calling an async function synchronously returns a Promise, which `sourceRunner.ts`'s transpiler runner awaits.
 */
function buildAsyncCompletionValueIIFE(
  statements: es.Statement[],
  usedIdentifiers: Set<string>,
): es.Statement {
  const resultId = create.identifier(getUniqueId(usedIdentifiers, 'result'));
  const trackedStatements = transformStatementsToTrackCompletionValue(statements, resultId);

  const body = create.blockStatement([
    create.variableDeclaration(
      [create.variableDeclarator(resultId, create.identifier('undefined'))],
      'let',
    ),
    ...trackedStatements,
    create.returnStatement(resultId),
  ]);

  const iife = create.blockArrowFunction([], body);
  iife.async = true;

  return create.expressionStatement(create.callExpression(iife, []));
}

function hasTopLevelAwait(program: es.Program): boolean {
  let found = false;
  recursive(program as Node, null, {
    // What is awaited in a function is not awaited by the chunk
    Function() {},
    AwaitExpression() {
      found = true;
    },
    ForOfStatement(node, state, c) {
      const { await: isAwait, left, right, body } = node as unknown as es.ForOfStatement;
      found ||= isAwait;
      for (const child of [left, right, body]) c(child, state);
    },
  });
  return found;
}

// The evaller goes into the `async` function with the statements, so that later chunks see what
// this one declares.
function wrapInAsyncFunction(body: es.Statement[], usedIdentifiers: Set<string>): es.Statement {
  // There is no completion value to take from a function, so the value is returned by hand
  const resultId = create.identifier(getUniqueId(usedIdentifiers, 'result'));
  const statements = [...body];
  let value: es.Expression = create.identifier('undefined');
  const declarations = [
    'VariableDeclaration',
    'FunctionDeclaration',
    'ClassDeclaration',
    'EmptyStatement',
  ];
  let last = statements.length - 1;
  while (last >= 0 && declarations.includes(statements[last].type)) last--;
  const statement = statements[last];
  if (statement?.type === 'ExpressionStatement') {
    statements[last] = create.constantDeclaration(resultId.name, statement.expression);
    value = resultId;
  }
  // In an object, or a value that is a promise would be awaited
  statements.push(
    create.returnStatement(create.objectExpression([create.property('value', value)])),
  );
  const wrapper = create.blockArrowFunction([], statements);
  wrapper.async = true;
  return create.expressionStatement(create.callExpression(wrapper, []));
}

function transpileToFullJS(
  originalProgram: es.Program,
  context: Context,
  skipUndefined: boolean,
): TranspiledResult {
  if (originalProgram.body.length === 0) {
    return { transpiled: '' };
  }

  const program = cloneDeep(originalProgram);

  const usedIdentifiers = new Set<string>([
    ...getIdentifiersInProgram(program),
    ...getIdentifiersInNativeStorage(context.nativeStorage),
  ]);

  const globalIds = getNativeIds(program, usedIdentifiers);
  checkForUndefinedVariables(program, context, globalIds, skipUndefined);

  const [importNodes, otherNodes] = transformImportDeclarations(
    program,
    create.memberExpression(create.identifier(NATIVE_STORAGE_ID), 'loadedModules'),
  );

  program.body = [...importNodes, ...otherNodes];
  getFunctionDeclarationNamesInProgram(program).forEach(id =>
    context.nativeStorage.previousProgramsIdentifiers.add(id),
  );
  getGloballyDeclaredIdentifiers(program).forEach(id =>
    context.nativeStorage.previousProgramsIdentifiers.add(id),
  );
  const statements = [
    evallerReplacer(create.identifier(NATIVE_STORAGE_ID), new Set()),
    create.expressionStatement(create.identifier('undefined')),
    ...importNodes,
    ...(otherNodes as es.Statement[]),
  ];
  const isAsync = hasTopLevelAwait(program);
  const transpiledProgram: es.Program = create.program(
    isAsync ? [wrapInAsyncFunction(statements, usedIdentifiers)] : statements,
  );

  const sourceMap = new SourceMapGenerator({ file: 'source' });
  const transpiled = generate(transpiledProgram, { sourceMap });
  const sourceMapJson = sourceMap.toJSON();

  return { transpiled, sourceMapJson, isAsync };
}

/**
 * `isAsync` selects dual/async-mode compilation: every call routes through `await callIfFuncAndRightArgsAsync` instead
 * of the plain trampoline, and the whole chunk runs inside an async IIFE. Ignored for `Chapter.FULL_JS`
 * (`transpileToFullJS`), where the
 * program says itself what it awaits.
 */
export function transpile(
  program: es.Program,
  context: Context,
  isPrelude: boolean,
  skipUndefined = false,
  isAsync = false,
): TranspiledResult {
  if (context.chapter === Chapter.FULL_JS) {
    return transpileToFullJS(program, context, true);
  } else {
    return transpileToSource(program, context, skipUndefined, isPrelude, isAsync);
  }
}
