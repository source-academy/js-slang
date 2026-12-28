import type { StepperExpression } from '../nodes';
import { StepperArrowFunctionExpression } from '../nodes/Expression/ArrowFunctionExpression';
import { StepperIdentifier } from '../nodes/Expression/Identifier';
import { StepperLiteral } from '../nodes/Expression/Literal';
import { getStepperNodeValue } from '../nodes/Expression/utils';
import { GeneralRuntimeError } from '../../errors/base';
import { InvalidParameterTypeError } from '../../errors/rttcErrors';
import { listBuiltinFunctions } from './lists';
import { isBuiltinFunction } from '.';

/**
 * The value of an argument, for checking its type: a function or a pair is represented by some
 * function or array.
 */
function valueOf(node: StepperExpression): unknown {
  // The result of a function that returns nothing is a literal, and `undefined` in the program is
  // a name, as the builtin functions are.
  if (node.type === 'Literal' && node.raw === 'undefined') return undefined;
  if (node.type === 'Identifier' && node.name !== 'undefined') return () => {};
  return getStepperNodeValue(node);
}

/** An argument as text: a string is itself, without quotes. */
function textOf(node: StepperExpression): string {
  return node.type === 'Literal' ? String(node.value) : node.toReplString();
}

function invalidArgument(expected: string, node: StepperExpression, funcName: string) {
  const actual = node.type === 'Literal' ? valueOf(node) : node;
  return new InvalidParameterTypeError(expected, actual, funcName);
}

function stringArgument(node: StepperExpression, funcName: string): string {
  const value = valueOf(node);
  if (typeof value !== 'string') throw invalidArgument('string', node, funcName);
  return value;
}

function numberArgument(node: StepperExpression, funcName: string): number {
  const value = valueOf(node);
  if (typeof value !== 'number') throw invalidArgument('number', node, funcName);
  return value;
}

function isKeyOf<T extends object>(key: string, object: T): key is string & keyof T {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export const miscBuiltinFunctions = {
  arity: {
    definition: (args: StepperExpression[]): StepperExpression => {
      if (args[0] instanceof StepperArrowFunctionExpression) {
        return new StepperLiteral(args[0].params.length);
      }

      if (args[0] instanceof StepperIdentifier) {
        const { name } = args[0];
        if (name.startsWith('math_')) {
          // Math builtins
          const member = name.split('_')[1];
          const func = isKeyOf(member, Math) ? Math[member] : undefined;
          if (typeof func !== 'function') {
            throw new GeneralRuntimeError('arity expects a function as argument');
          }
          return new StepperLiteral(func.length);
        }
        if (isKeyOf(name, listBuiltinFunctions)) {
          return new StepperLiteral(listBuiltinFunctions[name].arity);
        }

        if (isKeyOf(name, miscBuiltinFunctions)) {
          return new StepperLiteral(miscBuiltinFunctions[name].arity);
        }
      }

      throw new GeneralRuntimeError('arity expects a function as argument');
    },
    arity: 1,
  },
  char_at: {
    definition: (args: StepperExpression[]): StepperExpression => {
      const str = stringArgument(args[0], 'char_at');
      const index = numberArgument(args[1], 'char_at');
      return new StepperLiteral(str.charAt(index));
    },
    arity: 2,
  },
  display: {
    definition: (args: StepperExpression[]): StepperExpression => {
      return args[0];
    },
    arity: 1,
  },
  error: {
    definition: (args: StepperExpression[]): StepperExpression => {
      throw new Error(textOf(args[0]));
    },
    arity: 1,
  },
  get_time: {
    definition: (_args: StepperExpression[]): StepperExpression => {
      return new StepperLiteral(Date.now());
    },
    arity: 0,
  },
  is_boolean: {
    definition: (args: StepperExpression[]): StepperExpression => {
      return new StepperLiteral(typeof valueOf(args[0]) === 'boolean');
    },
    arity: 1,
  },
  is_function: {
    definition: (args: StepperExpression[]): StepperExpression => {
      return new StepperLiteral(
        args[0] instanceof StepperArrowFunctionExpression ||
          (args[0] instanceof StepperIdentifier && isBuiltinFunction(args[0].name)),
      );
    },
    arity: 1,
  },
  is_number: {
    definition: (args: StepperExpression[]): StepperExpression => {
      return new StepperLiteral(typeof valueOf(args[0]) === 'number');
    },
    arity: 1,
  },
  is_string: {
    definition: (args: StepperExpression[]): StepperExpression => {
      return new StepperLiteral(typeof valueOf(args[0]) === 'string');
    },
    arity: 1,
  },
  is_undefined: {
    definition: (args: StepperExpression[]): StepperExpression => {
      return new StepperLiteral(valueOf(args[0]) === undefined);
    },
    arity: 1,
  },
  parse_int: {
    definition: (args: StepperExpression[]): StepperExpression => {
      const str = stringArgument(args[0], 'parse_int');
      const radix = args.length > 1 ? numberArgument(args[1], 'parse_int') : 10;
      return new StepperLiteral(parseInt(str, radix));
    },
    arity: 2,
  },
  prompt: {
    definition: (args: StepperExpression[]): StepperExpression => {
      const result = window.prompt(textOf(args[0]));
      return new StepperLiteral(result !== null ? result : null);
    },
    arity: 0,
  },
  stringify: {
    definition: (args: StepperExpression[]): StepperExpression => {
      const value = args[0];
      let stringified;

      if (value instanceof StepperLiteral && valueOf(value) !== undefined) {
        stringified = JSON.stringify(value.value);
      } else {
        stringified = value.toReplString();
      }

      return new StepperLiteral(stringified);
    },
    arity: 1,
  },
};
