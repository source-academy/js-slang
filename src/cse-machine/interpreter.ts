/**
 * This interpreter implements an explicit-control evaluator.
 *
 * Heavily adapted from https://github.com/source-academy/JSpike/
 * and the legacy interpreter
 */

import type es from 'estree';
import { isArray } from 'lodash';

import type { IOptions } from '..';
import * as errors from '../errors/errors';
import type {
  Context,
  ContiguousArrayElements,
  Node,
  NodeTypeToNode,
  Result,
  StatementSequence,
  Value,
} from '../types';
import * as ast from '../utils/ast/astCreator';
import {
  filterImportDeclarations,
  getSourceVariableDeclaration,
  getSpecifierName,
  hasNoDeclarations,
  hasNoImportDeclarations,
} from '../utils/ast/helpers';
import {
  callIfFuncAndRightArgs,
  evaluateBinaryExpression,
  evaluateUnaryExpression,
} from '../utils/operators';
import * as rttc from '../utils/rttc';
import * as seq from '../utils/statementSeqTransform';
import { checkProgramForUndefinedVariables } from '../validator/validator';
import Closure from './closure';
import * as instr from './instrCreator';
import { Stack } from './stack';
import {
  type AppInstr,
  CSEBreak,
  type ControlItem,
  CseError,
  InstrType,
  type InstrTypeToInstr,
} from './types';
import {
  checkNumberOfArguments,
  checkStackOverFlow,
  createBlockEnvironment,
  createEnvironment,
  createProgramEnvironment,
  currentEnvironment,
  declareFunctionsAndVariables,
  declareIdentifier,
  defineVariable,
  envChanging,
  getVariable,
  handleArrayCreation,
  handleRuntimeError,
  handleSequence,
  hasBreakStatement,
  hasContinueStatement,
  isBlockStatement,
  isEnvArray,
  isEnvDependent,
  isInstr,
  isNode,
  isSimpleFunction,
  isStreamFn,
  popEnvironment,
  pushEnvironment,
  reduceConditional,
  setVariable,
  valueProducing,
} from './utils';

/** The commands the machine still has to execute: syntax tree nodes or instructions. */
export class Control extends Stack<ControlItem> {
  private numEnvDependentItems: number;
  public constructor(program?: es.Program | StatementSequence) {
    super();
    this.numEnvDependentItems = 0;
    if (program) this.push(program);
  }

  public canAvoidEnvInstr(): boolean {
    return this.numEnvDependentItems === 0;
  }

  public getNumEnvDependentItems(): number {
    return this.numEnvDependentItems;
  }

  public override pop(): ControlItem | undefined {
    const item = super.pop();
    if (item !== undefined && isEnvDependent(item)) {
      this.numEnvDependentItems--;
    }
    return item;
  }

  public override push(...items: ControlItem[]): void {
    const itemsNew: ControlItem[] = Control.simplifyBlocksWithoutDeclarations(...items);
    itemsNew.forEach((item: ControlItem) => {
      if (isEnvDependent(item)) {
        this.numEnvDependentItems++;
      }
    });
    super.push(...itemsNew);
  }

  /**
   * Converts block statements without declarations to StatementSequences before they are pushed on the control.
   * NOTE: this function handles any case where StatementSequence has to be converted back into BlockStatement due to type issues
   */
  private static simplifyBlocksWithoutDeclarations(...items: ControlItem[]): ControlItem[] {
    const itemsNew: ControlItem[] = [];
    items.forEach(item => {
      if (isNode(item) && isBlockStatement(item) && hasNoDeclarations(item.body)) {
        const seq: StatementSequence = ast.statementSequence(item.body, item.loc);
        itemsNew.push(seq);
      } else {
        itemsNew.push(item);
      }
    });
    return itemsNew;
  }
}

/** The intermediate results. */
export class Stash extends Stack<Value> {
  public constructor() {
    super();
  }
}

export function evaluate(program: es.Program, context: Context, options: IOptions): Value {
  try {
    checkProgramForUndefinedVariables(program, context);
  } catch (error) {
    context.errors.push(error);
    return new CseError(error);
  }
  seq.transform(program);

  try {
    context.runtime.isRunning = true;
    context.runtime.control = new Control(program);
    context.runtime.stash = new Stash();

    return runCSEMachine(
      context,
      context.runtime.control,
      context.runtime.stash,
      options.envSteps,
      options.stepLimit,
      options.isPrelude,
    );
  } catch (error) {
    return new CseError(error);
  } finally {
    context.runtime.isRunning = false;
  }
}

/**
 * Resumes evaluation after a breakpoint. Call only after `evaluate`, so that context.runtime.control and
 * context.runtime.stash are defined.
 */
export function resumeEvaluate(context: Context) {
  try {
    context.runtime.isRunning = true;
    return runCSEMachine(context, context.runtime.control!, context.runtime.stash!, -1, -1);
  } catch (error) {
    return new CseError(error);
  } finally {
    context.runtime.isRunning = false;
  }
}

function evaluateImports(program: es.Program, context: Context) {
  try {
    const [importNodeMap] = filterImportDeclarations(program);

    const environment = currentEnvironment(context);
    for (const [moduleName, nodes] of importNodeMap) {
      const functions = context.nativeStorage.loadedModules[moduleName];
      for (const node of nodes) {
        for (const spec of node.specifiers) {
          declareIdentifier(context, spec.local.name, spec, environment);
          let obj: any;

          switch (spec.type) {
            case 'ImportSpecifier': {
              obj = functions[getSpecifierName(spec.imported)];
              break;
            }
            case 'ImportDefaultSpecifier': {
              obj = functions.default;
              break;
            }
            case 'ImportNamespaceSpecifier': {
              obj = functions;
              break;
            }
          }

          defineVariable(context, spec.local.name, obj, true, spec);
        }
      }
    }
  } catch (error) {
    handleRuntimeError(context, error);
  }
}

/** The Promise<Result> for the output of the machine: finished, ran into a breakpoint, or ran into an error. */
export function CSEResultPromise(context: Context, value: Value): Promise<Result> {
  return new Promise(resolve => {
    if (value instanceof CSEBreak) {
      resolve({ status: 'suspended-cse-eval', context });
    } else if (value instanceof CseError) {
      resolve({ context, status: 'error' });
    } else {
      resolve({ status: 'finished', context, value });
    }
  });
}

/**
 * The primary loop of the explicit control evaluator. Returns a special break object if a breakpoint interrupts the
 * program; else the top value of the stash, usually the return value of the program.
 */
function runCSEMachine(
  context: Context,
  control: Control,
  stash: Stash,
  envSteps: number,
  stepLimit: number,
  isPrelude: boolean = false,
) {
  const eceState = generateCSEMachineStateStream(
    context,
    control,
    stash,
    envSteps,
    stepLimit,
    isPrelude,
  );

  // The state is not needed.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for (const _ of eceState) {
  }

  return stash.peek();
}

export function* generateCSEMachineStateStream(
  context: Context,
  control: Control,
  stash: Stash,
  envSteps: number,
  stepLimit: number,
  isPrelude: boolean = false,
) {
  context.runtime.break = false;
  context.runtime.nodes = [];

  let steps = 0;

  let command = control.peek();

  // The typeguard is there to guarantee that we are pushing a node (which should always be the case)
  if (command !== undefined && isNode(command)) {
    context.runtime.nodes.unshift(command);
  }

  while (command !== undefined) {
    // Capture a snapshot of the control and stash once the target step count is reached.
    if (!isPrelude && steps === envSteps) {
      yield { stash, control, steps };
      return;
    }
    if (!isPrelude && steps === stepLimit) {
      break;
    }

    if (isNode(command) && command.type === 'DebuggerStatement') {
      if (envSteps === -1) {
        context.runtime.breakpointSteps.push(steps);
      }
    }

    if (!isPrelude && envChanging(command)) {
      // The command is evaluated on the next step, which will change the environment.
      context.runtime.changepointSteps.push(steps + 1);
    }

    control.pop();
    if (isNode(command)) {
      context.runtime.nodes.shift();
      context.runtime.nodes.unshift(command);

      callEvaluator(command, context, control, stash, isPrelude);
      if (context.runtime.break && context.runtime.debuggerOn) {
        // Under isNode because context.runtime.break only changes after a debugger statement, which is
        // followed immediately by a node.
      }
    } else if (isInstr(command)) {
      callEvaluator(command, context, control, stash, isPrelude);
    }

    // Both empty: push undefined.
    if (control.isEmpty() && stash.isEmpty()) {
      stash.push(undefined);
    }
    command = control.peek();

    steps += 1;

    const evalResult = stash.peek();
    const mostRecentControlHeight =
      context.pendingStreamFnStack[context.pendingStreamFnStack.length - 1]?.[1];

    if (
      Array.isArray(evalResult) &&
      evalResult.length === 2 &&
      mostRecentControlHeight !== undefined &&
      control.size() === mostRecentControlHeight
    ) {
      const mostRecentNullaryFnId = context.pendingStreamFnStack.pop()?.[0];
      if (mostRecentNullaryFnId !== undefined) {
        if (!context.streamLineage.get(mostRecentNullaryFnId)) {
          context.streamLineage.set(mostRecentNullaryFnId, []);
        }
        context.streamLineage.get(mostRecentNullaryFnId)?.push((evalResult as any).id);
      }
    }

    if (!isPrelude) {
      context.runtime.envStepsTotal = steps;
    }

    yield { stash, control, steps };
  }
}

function callEvaluator(
  command: ControlItem,
  context: Context,
  control: Control,
  stash: Stash,
  isPrelude: boolean,
) {
  if (isNode(command)) {
    // @ts-expect-error Command type gets narrowed to never
    cmdEvaluators[command.type]({ command, context, control, stash, isPrelude });
  } else if (isInstr(command)) {
    // @ts-expect-error Command type gets narrowed to never
    cmdEvaluators[command.instrType]({ command, context, control, stash, isPrelude });
  }
}

type CmdEvaluator<T extends ControlItem> = (arg: {
  command: T;
  context: Context;
  control: Control;
  stash: Stash;
  isPrelude: boolean;
}) => void;

type CommandEvaluators = {
  [K in Node['type']]?: CmdEvaluator<NodeTypeToNode<K>>;
} & {
  [K in InstrType]?: CmdEvaluator<InstrTypeToInstr<K>>;
};

/** How the three registers of the machine respond to each ControlItem. */
const cmdEvaluators: CommandEvaluators = {
  /**
   * Statements
   */
  BlockStatement({ command, context, control }) {
    // Restores the environment after the block ends. Not needed when an env instruction is already on top (the
    // no-declarations case is handled at the transform stage, so no such block gets here).
    const next = control.peek();

    // Push ENVIRONMENT if the next control item exists and is not an environment instruction, or the control only
    // contains environment independent items.
    if (
      next &&
      !(isInstr(next) && next.instrType === InstrType.ENVIRONMENT) &&
      !control.canAvoidEnvInstr()
    ) {
      control.push(instr.envInstr(currentEnvironment(context), command));
    }

    const environment = createBlockEnvironment(context, 'blockEnvironment');
    declareFunctionsAndVariables(context, command, environment);
    pushEnvironment(context, environment);

    const seq = ast.statementSequence(command.body, command.loc);
    control.push(seq);
  },

  BreakStatement({ command, control }) {
    control.push(instr.breakInstr(command));
  },

  ContinueStatement({ command, control }) {
    control.push(instr.contInstr(command));
  },

  DebuggerStatement({ context }) {
    context.runtime.break = true;
  },

  ExpressionStatement({ command, context, control, stash, isPrelude }) {
    // Fast forward to the expression; otherwise the next step looks like it only removes ';'.
    callEvaluator(command.expression, context, control, stash, isPrelude);
  },

  ForStatement({ command, control }) {
    // All 3 parts will be defined due to parser rules
    const init = command.init!;
    const test = command.test!;
    const update = command.update!;

    // Loop control variable present; see the JavaScript §3 specification https://docs.sourceacademy.org/javascript/javascript_3.pdf
    if (init.type === 'VariableDeclaration' && init.kind === 'let') {
      const { id } = getSourceVariableDeclaration(init);
      control.push(
        ast.blockStatement(
          [
            init,
            ast.forStatement(
              ast.assignmentExpression(id, ast.identifier(id.name, command.loc), command.loc),
              test,
              update,
              ast.blockStatement(
                [
                  ast.variableDeclaration(
                    [
                      ast.variableDeclarator(
                        ast.identifier(`_copy_of_${id.name}`, command.loc),
                        ast.identifier(id.name, command.loc),
                        command.loc,
                      ),
                    ],
                    'const',
                    command.loc,
                  ),
                  ast.blockStatement(
                    [
                      ast.variableDeclaration(
                        [
                          ast.variableDeclarator(
                            ast.identifier(id.name, command.loc),
                            ast.identifier(`_copy_of_${id.name}`, command.loc),
                            command.loc,
                          ),
                        ],
                        'const',
                        command.loc,
                      ),
                      command.body,
                    ],
                    command.loc,
                  ),
                ],
                command.loc,
              ),
              command.loc,
            ),
          ],
          command.loc,
        ),
      );
    } else {
      if (hasBreakStatement(command.body as es.BlockStatement)) {
        control.push(instr.breakMarkerInstr(command));
      }
      control.push(instr.forInstr(init, test, update, command.body, command));
      control.push(test);
      control.push(instr.popInstr(command)); // Pop value from init assignment
      control.push(init);
      control.push(ast.identifier('undefined', command.loc)); // Return undefined if there is no loop execution
    }
  },

  FunctionDeclaration({ command, control }) {
    const lambdaExpression = ast.blockArrowFunction(
      command.params as es.Identifier[],
      command.body,
      command.loc,
    );
    const lambdaDeclaration = ast.constantDeclaration(
      command.id!.name,
      lambdaExpression,
      command.loc,
    );
    control.push(lambdaDeclaration);
  },

  IfStatement({ command, control }) {
    control.push(...reduceConditional(command));
  },

  ImportDeclaration() {},

  Program({ command, context, control, isPrelude }) {
    // After a program the current environment may be a local one, which breaks consecutive REPL programs. Reset it
    // to the global, program or prelude environment.
    while (
      currentEnvironment(context).name !== 'global' &&
      currentEnvironment(context).name !== 'programEnvironment' &&
      currentEnvironment(context).name !== 'prelude'
    ) {
      popEnvironment(context);
    }

    // If the program has outer declarations:
    // - Create the program environment (if none exists yet), and
    // - Declare the functions and variables in the program environment.
    if (!hasNoDeclarations(command.body) || !hasNoImportDeclarations(command.body)) {
      if (currentEnvironment(context).name !== 'programEnvironment') {
        const programEnv = createProgramEnvironment(context, isPrelude);
        pushEnvironment(context, programEnv);
      }
      const environment = currentEnvironment(context);
      evaluateImports(command, context);
      declareFunctionsAndVariables(context, command, environment);
    }

    if (command.body.length === 1) {
      control.push(...handleSequence(command.body));
    } else {
      const seq = ast.statementSequence(command.body as es.Statement[], command.loc);
      control.push(seq);
    }
  },

  ReturnStatement({ command, control }) {
    const next = control.peek();
    if (next && isInstr(next) && next.instrType === InstrType.MARKER) {
      control.pop();
    } else {
      control.push(instr.resetInstr(command));
    }
    if (command.argument) {
      control.push(command.argument);
    }
  },

  StatementSequence({ command, context, control, stash, isPrelude }) {
    if (command.body.length === 1) {
      const next = command.body[0];
      callEvaluator(next, context, control, stash, isPrelude);
    } else {
      control.push(...handleSequence(command.body));
    }
    return;
  },

  VariableDeclaration({ command, control }) {
    const { init, id } = getSourceVariableDeclaration(command);
    control.push(instr.popInstr(command));
    control.push(instr.assmtInstr(id.name, command));
    control.push(init);
  },

  WhileStatement({ command, control }) {
    if (hasBreakStatement(command.body as es.BlockStatement)) {
      control.push(instr.breakMarkerInstr(command));
    }
    control.push(instr.whileInstr(command.test, command.body, command));
    control.push(command.test);
    control.push(ast.identifier('undefined', command.loc)); // Return undefined if there is no loop execution
  },

  /**
   * Expressions
   */
  ArrayExpression({ command, control }) {
    const elems = command.elements as ContiguousArrayElements;
    const len = elems.length;

    control.push(instr.arrLitInstr(len, command));
    for (let i = len - 1; i >= 0; i--) {
      control.push(elems[i]);
    }
  },

  ArrowFunctionExpression({ command, context, stash, isPrelude }) {
    const closure = Closure.makeFromArrowFunction(
      command,
      currentEnvironment(context),
      context,
      true,
      isPrelude,
    );
    stash.push(closure);
  },

  AssignmentExpression({ command, control }) {
    if (command.left.type === 'MemberExpression') {
      control.push(instr.arrAssmtInstr(command));
      control.push(command.right);
      control.push(command.left.property);
      control.push(command.left.object);
    } else if (command.left.type === 'Identifier') {
      const id = command.left;
      control.push(instr.assmtInstr(id.name, command));
      control.push(command.right);
    }
  },

  BinaryExpression({ command, control }) {
    control.push(instr.binOpInstr(command.operator, command));
    control.push(command.right);
    control.push(command.left);
  },

  CallExpression({ command, control }) {
    control.push(instr.appInstr(command.arguments.length, command));
    for (let index = command.arguments.length - 1; index >= 0; index--) {
      control.push(command.arguments[index]);
    }
    control.push(command.callee);
  },

  ConditionalExpression({ command, control }) {
    control.push(...reduceConditional(command));
  },

  Identifier({ command, context, stash }) {
    stash.push(getVariable(context, command.name, command));
  },

  Literal({ command, stash }) {
    stash.push(command.value);
  },

  LogicalExpression({ command, control }) {
    if (command.operator === '&&') {
      control.push(
        ast.conditionalExpression(command.left, command.right, ast.literal(false), command.loc),
      );
    } else {
      control.push(
        ast.conditionalExpression(command.left, ast.literal(true), command.right, command.loc),
      );
    }
  },

  MemberExpression({ command, control }) {
    control.push(instr.arrAccInstr(command));
    control.push(command.property);
    control.push(command.object);
  },

  SpreadElement({ command, control }) {
    const arr = command.argument as es.ArrayExpression;
    control.push(instr.spreadInstr(arr));
    control.push(arr);
  },

  UnaryExpression({ command, control }) {
    control.push(instr.unOpInstr(command.operator, command));
    control.push(command.argument);
  },

  /**
   * Instructions
   */
  [InstrType.APPLICATION]({ command, context, control, stash }) {
    checkStackOverFlow(context, control);
    const args: Value[] = [];
    for (let index = 0; index < command.numOfArgs; index++) {
      args.unshift(stash.pop());
    }

    const func: Closure | Function = stash.pop();

    if (!(func instanceof Closure || func instanceof Function)) {
      handleRuntimeError(context, new errors.CallingNonFunctionValueError(func, command.srcNode));
    }

    if (func instanceof Closure) {
      checkNumberOfArguments(context, func, args, command.srcNode);

      const next = control.peek();

      // Push ENVIRONMENT if the next control item exists and is not an environment instruction, or the control only
      // contains environment independent items. A scheme language never skips it: the REPL there assumes the
      // environment is reset to the main one.
      if (
        next &&
        !(isInstr(next) && next.instrType === InstrType.ENVIRONMENT) &&
        !control.canAvoidEnvInstr()
      ) {
        control.push(instr.envInstr(currentEnvironment(context), command.srcNode));
      }

      // A non-nullary function gets an environment for its parameters, named unless the call is anonymous.
      if (args.length > 0) {
        const environment = createEnvironment(context, func, args, command.srcNode);
        pushEnvironment(context, environment);
      } else {
        context.runtime.environments.unshift(func.environment);
      }

      // Streams visualisation: push a nullary fn to pendingStreamFnStack, to map which nullary fn produces which pairs
      // (for nested nullary fns).
      if (func.node.params.length === 0) {
        context.pendingStreamFnStack.push([
          func.id,
          context.runtime.control !== null ? context.runtime.control.size() : 0,
        ]);
      }

      if (isSimpleFunction(func.node)) {
        // Closures convert ArrowExpressionStatements to BlockStatements
        const block = func.node.body as es.BlockStatement;
        const returnStatement = block.body[0] as es.ReturnStatement;
        control.push(returnStatement.argument ?? ast.identifier('undefined', returnStatement.loc));
      } else {
        if (control.peek()) {
          control.push(instr.markerInstr(command.srcNode));
        }
        control.push(func.node.body);
      }

      return;
    }

    // A built-in function: stash its result directly, without the CSE machine.
    try {
      const line = command.srcNode.loc?.start?.line ?? -1;
      const col = command.srcNode.loc?.start?.column ?? -1;
      const result = callIfFuncAndRightArgs(func, line, col, null, undefined, ...args);

      if (isStreamFn(func, result)) {
        // This is a special case for the `stream` built-in function, since it returns pairs
        // whose last element is a function. The CSE machine on the frontend will still draw
        // these functions like closures, and the tail of the "closures" will need to point
        // to where `stream` was called.
        //
        // TODO(#2130): remove this condition if `stream` becomes a pre-defined function
        Object.defineProperties(result[1], {
          environment: { value: currentEnvironment(context), writable: true },
        });
      }

      // Recursively adds `environment` and `id` to any arrays created, and adds them to the heap, deepest first.
      const attachEnvToResult = (value: any) => {
        // Built-in functions do not create circular arrays, so visited arrays need no tracking.
        if (isArray(value) && !isEnvArray(value)) {
          for (const item of value) {
            attachEnvToResult(item);
          }
          handleArrayCreation(context, value);
        }
      };
      attachEnvToResult(result);

      stash.push(result);
    } catch (error) {
      handleRuntimeError(context, error);
    }
  },

  [InstrType.ARRAY_ACCESS]({ command, context, stash }) {
    const index = stash.pop();
    const array = stash.pop();

    try {
      rttc.checkoutofRange(command.srcNode, index, context.chapter);

      rttc.checkArray(command.srcNode, array, context.chapter);
    } catch (error) {
      handleRuntimeError(context, error);
    }

    // Out of bounds: undefined, as per the specification.
    if (index >= array.length) {
      stash.push(undefined);
    } else {
      stash.push(array[index]);
    }
  },

  [InstrType.ARRAY_LITERAL]({ command, context, stash }) {
    const arity = command.arity;
    const array = [];
    for (let i = 0; i < arity; ++i) {
      array.unshift(stash.pop());
    }
    handleArrayCreation(context, array);
    stash.push(array);
  },

  [InstrType.ARRAY_ASSIGNMENT]({ stash }) {
    const value = stash.pop();
    const index = stash.pop();
    const array = stash.pop();
    array[index] = value;
    stash.push(value);
  },

  [InstrType.ASSIGNMENT]({ command, context, stash }) {
    if (command.declaration) {
      defineVariable(context, command.symbol, stash.peek(), command.constant, command.srcNode);
    } else {
      setVariable(context, command.symbol, stash.peek(), command.srcNode);
    }
  },

  [InstrType.BINARY_OP]({ command, context, stash }) {
    const right = stash.pop();
    const left = stash.pop();
    try {
      rttc.checkBinaryExpression(command.srcNode, command.symbol, context.chapter, [left, right]);
    } catch (error) {
      handleRuntimeError(context, error);
    }

    stash.push(evaluateBinaryExpression(command.symbol, left, right));
  },

  [InstrType.BRANCH]({ command, context, control, stash }) {
    const test = stash.pop();

    try {
      rttc.checkIfStatement(command.srcNode, test, context.chapter);
    } catch (error) {
      handleRuntimeError(context, error);
    }

    if (test) {
      if (!valueProducing(command.consequent)) {
        control.push(ast.identifier('undefined', command.consequent.loc));
      }
      control.push(command.consequent);
    } else if (command.alternate) {
      if (!valueProducing(command.alternate)) {
        control.push(ast.identifier('undefined', command.consequent.loc));
      }
      control.push(command.alternate);
    } else {
      control.push(ast.identifier('undefined', command.srcNode.loc));
    }
  },

  [InstrType.BREAK]({ command, control }) {
    const next = control.pop() as ControlItem;
    if (isInstr(next) && next.instrType === InstrType.BREAK_MARKER) {
    } else if (isInstr(next) && next.instrType === InstrType.ENVIRONMENT) {
      control.push(command);
      control.push(next); // Let instruction evaluate to restore env
    } else {
      control.push(command);
    }
  },

  [InstrType.BREAK_MARKER]() {},

  [InstrType.CONTINUE]({ command, control }) {
    const next = control.pop() as ControlItem;
    if (isInstr(next) && next.instrType === InstrType.CONTINUE_MARKER) {
    } else if (isInstr(next) && next.instrType === InstrType.ENVIRONMENT) {
      control.push(command);
      control.push(next); // Let instruction evaluate to restore env
    } else {
      control.push(command);
    }
  },

  [InstrType.CONTINUE_MARKER]() {},

  [InstrType.ENVIRONMENT]({ command, context }) {
    while (currentEnvironment(context).id !== command.env.id) {
      popEnvironment(context);
    }
  },

  [InstrType.FOR]({ command, context, control, stash }) {
    const test = stash.pop();

    try {
      rttc.checkIfStatement(command.srcNode, test, context.chapter);
    } catch (error) {
      handleRuntimeError(context, error);
    }

    if (test) {
      control.push(command);
      control.push(command.test);
      control.push(instr.popInstr(command.srcNode)); // Pop value from update
      control.push(command.update);
      if (hasContinueStatement(command.body as es.BlockStatement)) {
        control.push(instr.contMarkerInstr(command.srcNode));
      }
      if (!valueProducing(command.body)) {
        control.push(ast.identifier('undefined', command.body.loc));
      }
      control.push(command.body);
      control.push(instr.popInstr(command.srcNode)); // Pop previous body value
    }
  },

  [InstrType.POP]({ stash }) {
    stash.pop();
  },

  [InstrType.RESET]({ command, control }) {
    const cmdNext: ControlItem | undefined = control.pop();
    if (cmdNext && (!isInstr(cmdNext) || cmdNext.instrType !== InstrType.MARKER)) {
      control.push(instr.resetInstr(command.srcNode));
    }
  },

  [InstrType.SPREAD]({ command, context, control, stash }) {
    const array = stash.pop();

    try {
      rttc.checkArray(command.srcNode, array, context.chapter);
    } catch (error) {
      handleRuntimeError(context, error);
    }

    for (let i = 0; i < array.length; i++) {
      stash.push(array[i]);
    }

    const cont = control.getStack();
    const size = control.size();
    for (let i = size - 1; i >= 0; i--) {
      // At least one call instr is above: spread is not allowed inside arrays.
      if ((cont[i] as AppInstr).instrType === InstrType.APPLICATION) {
        (cont[i] as AppInstr).numOfArgs += array.length - 1;
        break; // only the nearest call instruction above
      }
    }
  },

  [InstrType.UNARY_OP]({ command, context, stash }) {
    const argument = stash.pop();
    try {
      rttc.checkUnaryExpression(command.srcNode, command.symbol, argument, context.chapter);
    } catch (error) {
      handleRuntimeError(context, error);
    }
    stash.push(evaluateUnaryExpression(command.symbol, argument));
  },

  [InstrType.WHILE]({ command, context, control, stash }) {
    const test = stash.pop();

    try {
      rttc.checkIfStatement(command.srcNode, test, context.chapter);
    } catch (error) {
      handleRuntimeError(context, error);
    }

    if (test) {
      control.push(command);
      control.push(command.test);
      if (hasContinueStatement(command.body as es.BlockStatement)) {
        control.push(instr.contMarkerInstr(command.srcNode));
      }
      if (!valueProducing(command.body)) {
        control.push(ast.identifier('undefined', command.body.loc));
      }
      control.push(command.body);
      control.push(instr.popInstr(command.srcNode)); // Pop previous body value
    }
  },
};
