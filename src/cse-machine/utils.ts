import type es from 'estree';
import { isFunction } from 'lodash';

import * as errors from '../errors/errors';
import { RuntimeSourceError } from '../errors/base';
import type {
  Context,
  Environment,
  Node,
  NodeTypeToNode,
  StatementSequence,
  Value,
} from '../types';
import * as ast from '../utils/ast/astCreator';
import { isIdentifier, isImportDeclaration, isVariableDeclaration } from '../utils/ast/typeGuards';
import assert from '../utils/assert';
import { extractDeclarations } from '../utils/ast/helpers';
import { validateFunctionArgCount } from '../utils/operators';
import Closure from './closure';
import Heap from './heap';
import * as instr from './instrCreator';
import type { Control } from './interpreter';
import {
  type AppInstr,
  type ControlItem,
  type EnvArray,
  type Instr,
  InstrType,
  type InstrTypeToInstr,
} from './types';

export const isInstr = (command: ControlItem): command is Instr => {
  return 'instrType' in command;
};

export const isNode = (command: ControlItem): command is Node => {
  return 'type' in command;
};

export const isAppInstr = (command: ControlItem): command is AppInstr => {
  return isInstr(command) && command.instrType === InstrType.APPLICATION;
};

export const isReturnStatement = (node: Node): node is es.ReturnStatement => {
  return node.type === 'ReturnStatement';
};

export const isIfStatement = (node: Node): node is es.IfStatement => {
  return node.type === 'IfStatement';
};

export const isBlockStatement = (node: Node): node is es.BlockStatement => {
  return node.type === 'BlockStatement';
};

export const isStatementSequence = (node: ControlItem): node is StatementSequence => {
  return isNode(node) && node.type === 'StatementSequence';
};

export const isRestElement = (node: Node): node is es.RestElement => {
  return node.type === 'RestElement';
};

export const uniqueId = (context: Context): string => {
  return `${context.runtime.objectCount++}`;
};

export const isEnvArray = (item: any): item is EnvArray => {
  return (
    Array.isArray(item) &&
    {}.hasOwnProperty.call(item, 'id') &&
    {}.hasOwnProperty.call(item, 'environment')
  );
};

/**
 * Returns whether `item` is a non-closure function that returns a stream.
 * If the function has been called already and we have the result, we can
 * pass it in here as a 2nd argument for stronger checking
 */
export const isStreamFn = (item: any, result?: any): result is [any, () => any] => {
  if (result == null || !Array.isArray(result) || result.length !== 2) return false;
  return (
    isFunction(item) &&
    !(item instanceof Closure) &&
    (item.name === 'stream' || {}.hasOwnProperty.call(item, 'environment'))
  );
};

/**
 * Adds the properties `id` and `environment` to the given array, and adds the array to the
 * current environment's heap. Adds the array to the heap of `envOverride` instead if it's defined.
 */
export const handleArrayCreation = (
  context: Context,
  array: any[],
  envOverride?: Environment,
): void => {
  const environment = envOverride ?? currentEnvironment(context);
  // Non-enumerable, so iterating the array does not return them.
  Object.defineProperties(array, {
    id: { value: uniqueId(context) },
    // Writable because the frontend modifies the environments of objects.
    environment: { value: environment, writable: true },
  });
  environment.heap.add(array as EnvArray);
};

/**
 * A helper function for handling sequences of statements.
 * Statements must be pushed in reverse order, and each statement is separated by a pop
 * instruction so that only the result of the last statement remains on stash.
 * Value producing statements have an extra pop instruction.
 */
export const handleSequence = (seq: es.Program['body']): ControlItem[] => {
  const result: ControlItem[] = [];
  let valueProduced = false;
  for (const command of seq) {
    if (!isImportDeclaration(command)) {
      if (valueProducing(command)) {
        if (valueProduced) {
          result.push(instr.popInstr(command));
        } else {
          valueProduced = true;
        }
      }
      result.push(command);
    }
  }
  return result.reverse();
};

export const reduceConditional = (
  node: es.IfStatement | es.ConditionalExpression,
): ControlItem[] => {
  return [instr.branchInstr(node.consequent, node.alternate, node), node.test];
};

/**
 * Whether a control item is value producing. JavaScript distinguishes value producing from non-value producing
 * statements; see https://sourceacademy.nus.edu.sg/sicpjs/4.1.2 exercise 4.8.
 */
export const valueProducing = (command: Node): boolean => {
  const type = command.type;
  return (
    type !== 'VariableDeclaration' &&
    type !== 'FunctionDeclaration' &&
    type !== 'ContinueStatement' &&
    type !== 'BreakStatement' &&
    type !== 'DebuggerStatement' &&
    (type !== 'BlockStatement' || command.body.some(valueProducing))
  );
};

/**
 * Whether a control item changes the environment.
 * There is a change in the environment when
 *  1. pushEnvironment() is called when creating a new frame, if there are variable declarations.
 *     Called in Program, BlockStatement, and Application instructions.
 *  2. there is an assignment.
 *     Called in Assignment and Array Assignment instructions.
 *  3. a new object is created.
 *     Called in ExpressionStatement that contains an ArrowFunctionExpression, or an ArrowFunctionExpression
 */
export const envChanging = (command: ControlItem): boolean => {
  if (isNode(command)) {
    const type = command.type;
    return (
      type === 'Program' ||
      type === 'BlockStatement' ||
      type === 'ArrowFunctionExpression' ||
      (type === 'ExpressionStatement' && command.expression.type === 'ArrowFunctionExpression')
    );
  } else if (isInstr(command)) {
    const type = command.instrType;
    return (
      type === InstrType.ENVIRONMENT ||
      type === InstrType.ARRAY_LITERAL ||
      type === InstrType.ASSIGNMENT ||
      type === InstrType.ARRAY_ASSIGNMENT ||
      (type === InstrType.APPLICATION && (command as AppInstr).numOfArgs > 0)
    );
  } else {
    // TODO(#2130) deal with scheme control items. As per the CSE machine paper, environment optimizations are ignored
    // for them.
    return true;
  }
};

// TODO(#2130): This type guard does not seem to be doing what it thinks its doing
/**
 * Whether the function is simple, i.e. contains a single return statement.
 */
export const getSoleReturnStatement = ({
  body,
}: es.ArrowFunctionExpression): es.ReturnStatement | undefined => {
  // A closure's body is always a block or a sequence of statements.
  if (!isBlockStatement(body) && !isStatementSequence(body)) return undefined;
  const [first] = body.body;
  return body.body.length === 1 && first.type === 'ReturnStatement' ? first : undefined;
};

/**
 * Environments
 */

export const currentEnvironment = (context: Context) => context.runtime.environments[0];

export const createEnvironment = (
  context: Context,
  closure: Closure,
  args: Value[],
  callExpression: es.CallExpression,
): Environment => {
  const environment: Environment = {
    name: isIdentifier(callExpression.callee)
      ? callExpression.callee.name
      : (closure.declaredName ?? closure.functionName),
    tail: closure.environment,
    head: {},
    heap: new Heap(),
    id: uniqueId(context),
    callExpression: {
      ...callExpression,
      arguments: args.map(ast.primitive),
    },
  };
  closure.node.params.forEach((param, index) => {
    if (isRestElement(param)) {
      const array = args.slice(index);
      handleArrayCreation(context, array, environment);
      environment.head[(param.argument as es.Identifier).name] = array;
    } else {
      environment.head[(param as es.Identifier).name] = args[index];
    }
  });
  return environment;
};

export const popEnvironment = (context: Context) => context.runtime.environments.shift();

export const pushEnvironment = (context: Context, environment: Environment) => {
  context.runtime.environments.unshift(environment);
  context.runtime.environmentTree.insert(environment);
};

export const createBlockEnvironment = (
  context: Context,
  name = 'blockEnvironment',
): Environment => {
  return {
    name,
    tail: currentEnvironment(context),
    head: {},
    heap: new Heap(),
    id: uniqueId(context),
  };
};

export const createProgramEnvironment = (context: Context, isPrelude: boolean): Environment => {
  return createBlockEnvironment(context, isPrelude ? 'prelude' : 'programEnvironment');
};

/**
 * Variables
 */

const UNASSIGNED_CONST = Symbol('const declaration');
const UNASSIGNED_LET = Symbol('let declaration');

export function declareIdentifier(
  context: Context,
  name: string,
  node:
    es.Declaration | es.ImportSpecifier | es.ImportDefaultSpecifier | es.ImportNamespaceSpecifier,
  environment: Environment,
  constant: boolean = false,
) {
  if (environment.head.hasOwnProperty(name)) {
    const descriptors = Object.getOwnPropertyDescriptors(environment.head);

    if (isVariableDeclaration(node)) {
      return handleRuntimeError(
        context,
        new errors.VariableRedeclarationError(node, name, !!descriptors[name].writable),
      );
    }

    assert(descriptors[name].writable === false, `${node.type} should not be reassignable`);

    return handleRuntimeError(
      context,
      new errors.VariableRedeclarationError(node, name, descriptors[name].writable),
    );
  }
  environment.head[name] = constant ? UNASSIGNED_CONST : UNASSIGNED_LET;
  return environment;
}

function declareVariables(
  context: Context,
  node: es.VariableDeclaration,
  environment: Environment,
) {
  const constant = node.kind === 'const';
  for (const id of extractDeclarations(node)) {
    declareIdentifier(context, id.name, node, environment, constant);
  }
}

export function declareFunctionsAndVariables(
  context: Context,
  node: es.BlockStatement | es.Program,
  environment: Environment,
) {
  for (const statement of node.body) {
    switch (statement.type) {
      case 'VariableDeclaration':
        declareVariables(context, statement, environment);
        break;
      case 'FunctionDeclaration':
        declareIdentifier(context, statement.id.name, statement, environment, true);
        break;
    }
  }
}

export function defineVariable(
  context: Context,
  name: string,
  value: Value,
  constant = false,
  node:
    | es.VariableDeclaration
    | es.ImportSpecifier
    | es.ImportDefaultSpecifier
    | es.ImportNamespaceSpecifier
    | es.FunctionDeclaration,
) {
  const environment = currentEnvironment(context);

  if (environment.head[name] !== UNASSIGNED_CONST && environment.head[name] !== UNASSIGNED_LET) {
    return handleRuntimeError(
      context,
      new errors.VariableRedeclarationError(node, name, !constant),
    );
  }

  if (constant && value instanceof Closure) {
    value.declaredName = name;
  }

  Object.defineProperty(environment.head, name, {
    value,
    writable: !constant,
    enumerable: true,
  });

  return environment;
}

export const getVariable = (context: Context, name: string, node: es.Identifier) => {
  let environment: Environment | null = currentEnvironment(context);
  while (environment) {
    if (environment.head.hasOwnProperty(name)) {
      if (
        environment.head[name] === UNASSIGNED_CONST ||
        environment.head[name] === UNASSIGNED_LET
      ) {
        return handleRuntimeError(context, new errors.UnassignedVariableError(name, node));
      } else {
        return environment.head[name];
      }
    } else {
      environment = environment.tail;
    }
  }
  return handleRuntimeError(context, new errors.UndefinedVariableError(name, node));
};

export const setVariable = (
  context: Context,
  name: string,
  value: any,
  node: es.AssignmentExpression,
) => {
  let environment: Environment | null = currentEnvironment(context);
  while (environment) {
    if (environment.head.hasOwnProperty(name)) {
      if (
        environment.head[name] === UNASSIGNED_CONST ||
        environment.head[name] === UNASSIGNED_LET
      ) {
        return handleRuntimeError(context, new errors.UnassignedVariableError(name, node));
      }
      const descriptors = Object.getOwnPropertyDescriptors(environment.head);
      if (descriptors[name].writable) {
        environment.head[name] = value;
        return undefined;
      }
      return handleRuntimeError(context, new errors.ConstAssignmentError(node, name));
    } else {
      environment = environment.tail;
    }
  }
  return handleRuntimeError(context, new errors.UndefinedVariableError(name, node));
};

export function handleRuntimeError(context: Context, error: RuntimeSourceError<any>) {
  context.errors.push(error);
  throw error;
}

export const checkNumberOfArguments = (
  context: Context,
  callee: Closure | Value,
  args: Value[],
  exp: es.CallExpression,
) => {
  if (callee instanceof Closure) {
    const params = callee.node.params;
    const hasRest = params[params.length - 1]?.type === 'RestElement';
    const minArgs = params.filter(
      each => each.type !== 'AssignmentPattern' && each.type !== 'RestElement',
    ).length;

    try {
      validateFunctionArgCount(
        exp,
        args.length,
        minArgs,
        hasRest || params.length,
        callee.declaredName,
      );
    } catch (error) {
      return handleRuntimeError(context, error);
    }
  }
  // No need to check args for builtins, checking is done by callIfFuncAndRightArgs
  return undefined;
};

/**
 * Throws when the control grows beyond 1.0 x 10^5 items, about 10mb of space by measurement.
 */
export const checkStackOverFlow = (context: Context, control: Control) => {
  if (control.size() > 100000) {
    const stacks: es.CallExpression[] = [];
    let counter = 0;
    for (
      let i = 0;
      counter < errors.MaximumStackLimitExceededError.MAX_CALLS_TO_SHOW &&
      i < context.runtime.environments.length;
      i++
    ) {
      if (context.runtime.environments[i].callExpression) {
        stacks.unshift(context.runtime.environments[i].callExpression!);
        counter++;
      }
    }
    handleRuntimeError(
      context,
      new errors.MaximumStackLimitExceededError(context.runtime.nodes[0], stacks),
    );
  }
};

export const hasReturnStatementIf = (statement: es.IfStatement): boolean => {
  let hasReturn = true;
  // Parser enforces that if/else have braces (block statement)
  hasReturn = hasReturn && hasReturnStatement(statement.consequent as es.BlockStatement);
  if (statement.alternate) {
    if (isIfStatement(statement.alternate)) {
      hasReturn = hasReturn && hasReturnStatementIf(statement.alternate);
    } else if (isBlockStatement(statement.alternate) || isStatementSequence(statement.alternate)) {
      hasReturn = hasReturn && hasReturnStatement(statement.alternate);
    }
  }
  return hasReturn;
};

export const hasReturnStatement = (block: es.BlockStatement | StatementSequence): boolean => {
  let hasReturn = false;
  for (const statement of block.body) {
    if (isReturnStatement(statement)) {
      hasReturn = true;
    } else if (isIfStatement(statement)) {
      // Parser enforces that if/else have braces (block statement)
      hasReturn = hasReturn || hasReturnStatementIf(statement);
    } else if (isBlockStatement(statement) || isStatementSequence(statement)) {
      hasReturn = hasReturn && hasReturnStatement(statement);
    }
  }
  return hasReturn;
};

function nodeVisitor(node: Node, type: Node['type']): boolean {
  switch (node.type) {
    case 'BlockStatement':
    case 'StatementSequence':
    case 'Program':
      return node.body.some(each => nodeVisitor(each, type));
    case 'IfStatement': {
      const { consequent, alternate } = node;
      if (nodeVisitor(consequent, type)) return true;

      return !!alternate && nodeVisitor(alternate, type);
    }
    default:
      return node.type === type;
  }
}

export const hasBreakStatement = (block: es.Statement | StatementSequence): boolean => {
  return nodeVisitor(block, 'BreakStatement');
};

export const hasContinueStatement = (block: es.Statement | StatementSequence): boolean => {
  return nodeVisitor(block, 'ContinueStatement');
};

type GetNodeKeys<T extends ControlItem> = {
  [K in keyof T as T[K] extends Node | null | undefined ? K : never]: K;
};
type KeysOfNodeProperties<T extends ControlItem> = GetNodeKeys<T>[keyof GetNodeKeys<T>];

/**
 * How to calculate whether a ControlItem is env dependent:
 * - If a boolean is provided, that value is used directly
 * - If a string is provided, it is treated as the name of a property. `isEnvDependent` is then called on the value of that property.
 * - If an array of strings is provided, all values are treated as names of properties and `isEnvDependent` is called on all
 * their values
 * - If a function is provided, the function is called with the node and the return value is used
 */
type EnvDependentCalculator<T extends ControlItem> =
  ((item: T) => boolean) | boolean | KeysOfNodeProperties<T> | KeysOfNodeProperties<T>[];

type EnvCalculators = {
  [K in Node['type']]?: EnvDependentCalculator<NodeTypeToNode<K>>;
} & {
  [K in InstrType]?: EnvDependentCalculator<InstrTypeToInstr<K>>;
};

const envCalculators: EnvCalculators = {
  ArrayExpression: ({ elements }) => elements.some(isEnvDependent),
  ArrowFunctionExpression: true,
  AssignmentExpression: ['left', 'right'],
  BlockStatement: ({ body }) => body.some(isEnvDependent),
  BinaryExpression: ['left', 'right'],
  BreakStatement: false,
  CallExpression: node => [node.callee, ...node.arguments].some(isEnvDependent),
  ConditionalExpression: ['alternate', 'consequent', 'test'],
  ContinueStatement: false,
  DebuggerStatement: false,
  ExpressionStatement: 'expression',
  ForStatement: ['body', 'init', 'test', 'update'],
  FunctionDeclaration: true,
  Identifier: true,
  IfStatement: ['alternate', 'consequent', 'test'],
  ImportDeclaration: ({ specifiers }) => specifiers.some(isEnvDependent),
  ImportDefaultSpecifier: true,
  ImportSpecifier: true,
  Literal: false,
  LogicalExpression: ['left', 'right'],
  MemberExpression: ['object', 'property'],
  Program: ({ body }) => body.some(isEnvDependent),
  ReturnStatement: 'argument',
  StatementSequence: ({ body }) => body.some(isEnvDependent),
  UnaryExpression: 'argument',
  VariableDeclaration: true,
  WhileStatement: ['body', 'test'],

  [InstrType.APPLICATION]: true,
  [InstrType.ARRAY_ACCESS]: false,
  [InstrType.ARRAY_ASSIGNMENT]: false,
  [InstrType.ARRAY_LITERAL]: true,
  [InstrType.ASSIGNMENT]: true,
  [InstrType.BINARY_OP]: false,
  [InstrType.BRANCH]: ['alternate', 'consequent'],
  [InstrType.BREAK_MARKER]: false,
  [InstrType.CONTINUE]: false,
  [InstrType.CONTINUE_MARKER]: false,
  [InstrType.ENVIRONMENT]: false,
  [InstrType.MARKER]: false,
  [InstrType.POP]: false,
  [InstrType.RESET]: false,
  [InstrType.SPREAD]: false,
  [InstrType.UNARY_OP]: false,
  [InstrType.WHILE]: ['body', 'test'],
  [InstrType.FOR]: ['body', 'init', 'test', 'update'],
};
/**
 * Checks whether the evaluation of the given control item depends on the current environment.
 * The item is also considered environment dependent if its evaluation introduces
 * environment dependent items
 * @param item The control item to be checked
 * @return `true` if the item is environment dependent, else `false`.
 */

export function isEnvDependent(item: ControlItem | null | undefined): boolean {
  if (item === null || item === undefined) {
    return false;
  }

  if (item.isEnvDependent !== undefined) {
    return item.isEnvDependent;
  }

  let calculator;
  if (isNode(item)) {
    calculator = envCalculators[item.type];
  } else if (isInstr(item)) {
    calculator = envCalculators[item.instrType];
  }

  switch (typeof calculator) {
    case 'boolean': {
      item.isEnvDependent = calculator;
      break;
    }
    case 'string': {
      // @ts-expect-error Indexing with an arbitrary index
      item.isEnvDependent = isEnvDependent(item[calculator]);
      break;
    }
    case 'function': {
      // @ts-expect-error Function parameter gets narrowed to never
      item.isEnvDependent = calculator(item);
      break;
    }
    case 'undefined': {
      item.isEnvDependent = false;
      break;
    }
    default: {
      if (!Array.isArray(calculator)) throw new Error(`Invalid setter for ${item}: ${calculator}`);

      // @ts-expect-error Indexing with an arbitrary index
      item.isEnvDependent = calculator.some(each => isEnvDependent(item[each]));
      break;
    }
  }

  return item.isEnvDependent;
}
