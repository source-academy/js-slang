import { expect, test } from 'vitest';
import { Chapter } from '../../langs';
import { stripIndent } from '../../utils/formatters';
import {
  expectFinishedResult,
  expectParsedError,
  testFailure,
  testSuccess,
} from '../../utils/testing';
import type { TestOptions } from '../../utils/testing/types';

async function expectDifferentParsedErrors(
  code1: string,
  code2: string,
  options: TestOptions = {},
) {
  const [err1, err2] = await Promise.all([
    testFailure(code1, options),
    testFailure(code2, options),
  ]);

  expect(err1).not.toEqual(err2);
}

const undefinedVariable = stripIndent`
im_undefined;
`;
const undefinedVariableVerbose = stripIndent`
"enable verbose";
im_undefined;
`;
const optionEC = { executionMethod: 'cse-machine' } as const;
const optionEC1 = { chapter: Chapter.SOURCE_1, executionMethod: 'cse-machine' } as const;
const optionEC2 = { chapter: Chapter.SOURCE_2, executionMethod: 'cse-machine' } as const;
const optionEC3 = { chapter: Chapter.SOURCE_3, executionMethod: 'cse-machine' } as const;
const optionEC4 = { chapter: Chapter.SOURCE_4, executionMethod: 'cse-machine' } as const;

test('Undefined variable error is thrown', () => {
  return expectParsedError(undefinedVariable, optionEC).toEqual(
    'Line 1: Name im_undefined not declared.',
  );
});

test('Undefined variable error is thrown - verbose', async ({ expect }) => {
  const errStr = await testFailure(undefinedVariableVerbose, optionEC);
  expect(errStr).toMatchInlineSnapshot(`
            "Line 2, Column 0: Name im_undefined not declared.
            Before you can read the value of im_undefined, you need to declare it as a variable or a constant. You can do this using the let or const keywords.
            "
          `);
});

const undefinedUnreachedVariable = stripIndent`
const a = 1;
if (false) {
  im_undefined;
} else {
  a;
}
`;

test('Undefined variables are caught even when unreached', () => {
  return expectParsedError(undefinedUnreachedVariable, optionEC).toEqual(
    'Line 3: Name im_undefined not declared.',
  );
});

test('Undefined variable error message differs from verbose version', () => {
  return expectDifferentParsedErrors(undefinedVariable, undefinedVariableVerbose, optionEC);
});

const arrayaccessnotarray = '1[3];';

test('Array access should have an array as object', () => {
  return expectParsedError(arrayaccessnotarray, optionEC4).toEqual(
    'Line 1: Expected array, got number.',
  );
});

const spreadelementnotarray = stripIndent`
const f = x => x;
f(...1);
`;

test('Spread should have array as the argument', () => {
  return expectParsedError(spreadelementnotarray, optionEC4).toEqual(
    'Line 2: Expected array, got number.',
  );
});

const assignToBuiltin = stripIndent`
map = 5;
`;

const assignToBuiltinVerbose = stripIndent`
  "enable verbose";
  map = 5;
`;

test('Error when assigning to builtin', () => {
  return expectParsedError(assignToBuiltin, optionEC3).toEqual(
    'Line 1: Cannot assign new value to constant map.',
  );
});

test('Error when assigning to builtin - verbose', async ({ expect }) => {
  const errStr = await testFailure(assignToBuiltinVerbose, optionEC3);
  expect(errStr).toMatchInlineSnapshot(`
            "Line 2, Column 0: Cannot assign new value to constant map.
            As map was declared as a constant, its value cannot be changed. You will have to declare a new variable.
            "
          `);
});

test('Assigning to builtin error message differs from verbose version', () => {
  return expectDifferentParsedErrors(assignToBuiltin, assignToBuiltinVerbose, {
    executionMethod: 'cse-machine',
  });
});
const assignToBuiltin1 = stripIndent`
undefined = 5;
`;

const assignToBuiltinVerbose1 = stripIndent`
  "enable verbose";
  undefined = 5;
`;

test('Error when assigning to keyword', () => {
  return expectParsedError(assignToBuiltin1, optionEC3).toEqual(
    'Line 1: Cannot assign new value to constant undefined.',
  );
});

test('Error when assigning to keyword - verbose', async ({ expect }) => {
  const errStr = await testFailure(assignToBuiltinVerbose1, optionEC3);
  expect(errStr).toMatchInlineSnapshot(`
            "Line 2, Column 0: Cannot assign new value to constant undefined.
            As undefined was declared as a constant, its value cannot be changed. You will have to declare a new variable.
            "
          `);
});

test('Assigning to keyword error message differs from verbose version', () => {
  return expectDifferentParsedErrors(assignToBuiltin1, assignToBuiltinVerbose1, {
    executionMethod: 'cse-machine',
  });
});

test('Nice errors when errors occur inside builtins 1', () => {
  return expectParsedError(`parse_int("10");`, optionEC4).toEqual(
    'Line 1: parse_int: Expected 2 arguments, but got 1.',
  );
});

test('Nice errors when errors occur inside builtins 2', () => {
  return expectParsedError(`parse("'");`, optionEC4).toEqual(
    'Line 1: parse: SyntaxError: Unterminated string constant (1:0)',
  );
});

test("Builtins don't create additional errors when it's not their fault", () => {
  return expectParsedError(
    stripIndent`
    function f(x) {
      return a;
    }
    map(f, list(1, 2));
  `,
    optionEC4,
  ).toEqual('Line 2: Name a not declared.');
});

test(
  'Infinite recursion with a block bodied function',
  { timeout: process.env.GITHUB_ACTIONS ? 30_000 : 15_000 },
  () => {
    return expectParsedError(
      stripIndent`
    function i(n) {
      return n === 0 ? 0 : 1 + i(n-1);
    }
    i(300000);
  `,
      optionEC4,
    ).toEqual(expect.stringMatching(/Maximum call stack size exceeded\n *(i\(\d*\)[^i]{2,4}){3}/));
  },
);

test(
  'Infinite recursion with function calls in argument',
  { timeout: process.env.GITHUB_ACTIONS ? 35_000 : 20_000 },
  () => {
    return expectParsedError(
      stripIndent`
    function i(n, redundant) {
      return n === 0 ? 0 : 1 + i(n-1, r());
    }
    function r() {
      return 1;
    }
    i(300000, 1);
  `,
      optionEC4,
    ).toEqual(
      expect.stringMatching(/Maximum call stack size exceeded\n *(i\(\d*, 1\)[^i]{2,4}){2}[ir]/),
    );
  },
);

test('Infinite recursion of mutually recursive functions', { timeout: 15_000 }, () => {
  return expectParsedError(
    stripIndent`
    function f(n) {
      return n === 0 ? 0 : 1 + g(n - 1);
    }
    function g(n) {
      return 1 + f(n);
    }
    f(200000);
  `,
    optionEC4,
  ).toEqual(
    expect.stringMatching(
      /Maximum call stack size exceeded\n([^f]*f[^g]*g[^f]*f|[^g]*g[^f]*f[^g]*g)/,
    ),
  );
});

const callingNonFunctionValueUndefined = stripIndent`
undefined();
`;

const callingNonFunctionValueUndefinedVerbose = stripIndent`
"enable verbose";
  undefined();
`;
// should not be different when error passing is fixed
test('Error when calling non function value undefined', () => {
  return expectParsedError(callingNonFunctionValueUndefined, optionEC).toEqual(
    'Line 1: Calling non-function value undefined.',
  );
});

test('Error when calling non function value undefined - verbose', async ({ expect }) => {
  const errStr = await testFailure(callingNonFunctionValueUndefinedVerbose, optionEC);
  expect(errStr).toMatchInlineSnapshot(`
            "Line 2, Column 2: Calling non-function value undefined.
            Because undefined is not a function, you cannot run undefined().
            "
          `);
});

test('Calling non function value undefined error message differs from verbose version', () => {
  return expectDifferentParsedErrors(
    callingNonFunctionValueUndefined,
    callingNonFunctionValueUndefinedVerbose,
    optionEC,
  );
});

const callingNonFunctionValueUndefinedArgs = stripIndent`
undefined(1, true);
`;

const callingNonFunctionValueUndefinedArgsVerbose = stripIndent`
"enable verbose";
  undefined(1, true);
`;
// should not be different when error passing is fixed
test('Error when calling non function value undefined with arguments', () => {
  return expectParsedError(callingNonFunctionValueUndefinedArgs, optionEC).toEqual(
    'Line 1: Calling non-function value undefined.',
  );
});

test('Error when calling non function value undefined with arguments - verbose', async ({
  expect,
}) => {
  const errStr = await testFailure(callingNonFunctionValueUndefinedArgsVerbose, optionEC);
  expect(errStr).toMatchInlineSnapshot(`
          "Line 2, Column 2: Calling non-function value undefined.
          Because undefined is not a function, you cannot run undefined(1, true).
          "
        `);
});

test('Calling non function value undefined with arguments error message differs from verbose version', () => {
  return expectDifferentParsedErrors(
    callingNonFunctionValueUndefinedArgs,
    callingNonFunctionValueUndefinedArgsVerbose,
    optionEC,
  );
});

const callingNonFunctionValueNull = stripIndent`
null();
`;

const callingNonFunctionValueNullVerbose = stripIndent`
"enable verbose";
  null();
`;

test('Error when calling non function value null', () => {
  return expectParsedError(callingNonFunctionValueNull, optionEC).toEqual(
    'Line 1: null literals are not allowed.',
  );
});

test('Error when calling non function value null - verbose', async ({ expect }) => {
  const errStr = await testFailure(callingNonFunctionValueNullVerbose, optionEC);
  expect(errStr).toMatchInlineSnapshot(`
    "Line 2, Column 2: null literals are not allowed.
    They're not part of the JavaScript §1 specs.
    "
  `);
});

test('Calling non function value null error message differs from verbose version', () => {
  return expectDifferentParsedErrors(
    callingNonFunctionValueNull,
    callingNonFunctionValueNullVerbose,
    optionEC,
  );
});

const callingNonFunctionValueTrue = stripIndent`
true();
`;
const callingNonFunctionValueTrueVerbose = stripIndent`
"enable verbose";
  true();
`;

test('Error when calling non function value true', () => {
  return expectParsedError(callingNonFunctionValueTrue, optionEC).toEqual(
    'Line 1: Calling non-function value true.',
  );
});

test('Error when calling non function value true - verbose', async ({ expect }) => {
  const errStr = await testFailure(callingNonFunctionValueTrueVerbose, optionEC);
  expect(errStr).toMatchInlineSnapshot(`
            "Line 2, Column 2: Calling non-function value true.
            Because true is not a function, you cannot run true().
            "
          `);
});

test('Calling non function value true error message differs from verbose version', () => {
  return expectDifferentParsedErrors(
    callingNonFunctionValueTrue,
    callingNonFunctionValueTrueVerbose,
    optionEC,
  );
});

const callingNonFunctionValue0 = stripIndent`
0();
`;

const callingNonFunctionValue0Verbose = stripIndent`
"enable verbose";
  0();
`;

test('Error when calling non function value 0', () => {
  return expectParsedError(callingNonFunctionValue0, optionEC).toEqual(
    'Line 1: Calling non-function value 0.',
  );
});

test('Error when calling non function value 0 - verbose', async ({ expect }) => {
  const errStr = await testFailure(callingNonFunctionValue0Verbose, optionEC);
  expect(errStr).toMatchInlineSnapshot(`
            "Line 2, Column 2: Calling non-function value 0.
            Because 0 is not a function, you cannot run 0(). If you were planning to perform multiplication by 0, you need to use the * operator.
            "
          `);
});

test('Calling non function value 0 error message differs from verbose version', () => {
  return expectDifferentParsedErrors(
    callingNonFunctionValue0,
    callingNonFunctionValue0Verbose,
    optionEC,
  );
});

const callingNonFunctionValueString = stripIndent`
'string'();
`;

const callingNonFunctionValueStringVerbose = stripIndent`
"enable verbose";
  'string'();
`;

test('Error when calling non function value "string"', () => {
  return expectParsedError(callingNonFunctionValueString, optionEC).toEqual(
    'Line 1: Calling non-function value "string".',
  );
});

test('Error when calling non function value "string" - verbose', async ({ expect }) => {
  const errStr = await testFailure(callingNonFunctionValueStringVerbose, optionEC);
  expect(errStr).toMatchInlineSnapshot(`
            "Line 2, Column 2: Calling non-function value \\"string\\".
            Because \\"string\\" is not a function, you cannot run \\"string\\"().
            "
          `);
});

test('Calling non function value string error message differs from verbose version', () => {
  return expectDifferentParsedErrors(
    callingNonFunctionValueString,
    callingNonFunctionValueStringVerbose,
    optionEC,
  );
});

const callingNonFunctionValueArray = stripIndent`
[1]();
`;

const callingNonFunctionValueArrayVerbose = stripIndent`
"enable verbose";
[1]();
`;

test('Error when calling non function value array', () => {
  return expectParsedError(callingNonFunctionValueArray, optionEC3).toEqual(
    'Line 1: Calling non-function value [1].',
  );
});

test('Error when calling non function value array - verbose', async ({ expect }) => {
  const errStr = await testFailure(callingNonFunctionValueArrayVerbose, optionEC3);
  expect(errStr).toMatchInlineSnapshot(`
            "Line 2, Column 0: Calling non-function value [1].
            Because [1] is not a function, you cannot run [1]().
            "
          `);
});

test('Calling non function value array error message differs from verbose version', () => {
  return expectDifferentParsedErrors(
    callingNonFunctionValueArray,
    callingNonFunctionValueArrayVerbose,
    optionEC,
  );
});

const callingNonFunctionValueObject = stripIndent`
({a: 1})();
`;

const callingNonFunctionValueObjectVerbose = stripIndent`
"enable verbose";
({a: 1})();
`;
test('Calling non function value object error message differs from verbose version', () => {
  return expectDifferentParsedErrors(
    callingNonFunctionValueObject,
    callingNonFunctionValueObjectVerbose,
    optionEC,
  );
});

test('Error when calling function with too few arguments', () => {
  return expectParsedError(
    stripIndent`
    function f(x) {
      return x;
    }
    f();
  `,
    optionEC,
  ).toEqual('Line 4: f: Expected 1 arguments, but got 0.');
});

test('Error when calling function with too few arguments - verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
      function f(x) {
        return x;
      }
      f();
    `,
    optionEC,
  );

  expect(errStr).toMatchInlineSnapshot(`
            "Line 5, Column 2: f: Expected 1 arguments, but got 0.
            Try calling f again, but with 1 argument instead. Remember that arguments are separated by a ',' (comma).
            "
          `);
});

test('Error when calling function with too many arguments', () => {
  return expectParsedError(
    stripIndent`
    function f(x) {
      return x;
    }
    f(1, 2);
  `,
    optionEC,
  ).toEqual('Line 4: f: Expected 1 arguments, but got 2.');
});

test('Error when calling function with too many arguments - verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
      function f(x) {
        return x;
      }
      f(1, 2);
    `,
    optionEC,
  );

  expect(errStr).toMatchInlineSnapshot(`
            "Line 5, Column 2: f: Expected 1 arguments, but got 2.
            Try calling f again, but with 1 argument instead. Remember that arguments are separated by a ',' (comma).
            "
          `);
});

test('Error when calling arrow function with too few arguments', () => {
  return expectParsedError(
    stripIndent`
    const f = x => x;
    f();
  `,
    optionEC,
  ).toEqual('Line 2: f: Expected 1 arguments, but got 0.');
});

test('Error when calling arrow function with too few arguments - verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
  "enable verbose";
    const f = x => x;
    f();
  `,
    optionEC,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 2: f: Expected 1 arguments, but got 0.
            Try calling f again, but with 1 argument instead. Remember that arguments are separated by a ',' (comma).
            "
          `);
});

test('Error when calling arrow function with too many arguments', () => {
  return expectParsedError(
    stripIndent`
    const f = x => x;
    f(1, 2);
  `,
    optionEC,
  ).toEqual('Line 2: f: Expected 1 arguments, but got 2.');
});

test('Error when calling arrow function with too many arguments - verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
      const f = x => x;
      f(1, 2);
    `,
    optionEC,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 2: f: Expected 1 arguments, but got 2.
            Try calling f again, but with 1 argument instead. Remember that arguments are separated by a ',' (comma).
            "
          `);
});

test('Error when calling function from member expression with too many arguments', () => {
  return expectParsedError(
    stripIndent`
    const f = [x => x];
    f[0](1, 2);
  `,
    optionEC3,
  ).toEqual('Line 2: Expected 1 arguments, but got 2.');
});

test('Error when calling function from member expression with too many arguments - verbose', async ({
  expect,
}) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
      const f = [x => x];
      f[0](1, 2);
    `,
    optionEC3,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 2: Expected 1 arguments, but got 2.
            Try calling the function again, but with 1 argument instead. Remember that arguments are separated by a ',' (comma).
            "
          `);
});

test('Error when calling arrow function in tail call with too many arguments - verbose', async () => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
    const g = () => 1;
    const f = x => g(x);
    f(1);
  `,
    optionEC,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 15: g: Expected 0 arguments, but got 1.
            Try calling g again without arguments.
            "
          `);
});

test('Error when calling arrow function in tail call with too many arguments', () => {
  return expectParsedError(
    stripIndent`
    const g = () => 1;
    const f = x => g(x);
    f(1);
  `,
    optionEC,
  ).toEqual('Line 2: g: Expected 0 arguments, but got 1.');
});

test('Error when calling builtin function in with too many arguments', () => {
  return expectParsedError(`is_number(1, 2, 3);`, optionEC).toEqual(
    'Line 1: is_number: Expected 1 arguments, but got 3.',
  );
});

test('Error when calling builtin function in with too few arguments', () => {
  return expectParsedError(`parse_int("");`, optionEC).toEqual(
    'Line 1: parse_int: Expected 2 arguments, but got 1.',
  );
});

test('No error when calling list function in with variable arguments', async ({ expect }) => {
  const {
    result: { value },
  } = await testSuccess(
    stripIndent`
    list();
    list(1);
    list(1, 2, 3);
    list(1, 2, 3, 4, 5, 6, 6);
  `,
    optionEC2,
  );
  expect(value).toMatchInlineSnapshot(`
            Array [
              1,
              Array [
                2,
                Array [
                  3,
                  Array [
                    4,
                    Array [
                      5,
                      Array [
                        6,
                        Array [
                          6,
                          null,
                        ],
                      ],
                    ],
                  ],
                ],
              ],
            ]
          `);
});

test('No error when calling display function in with variable arguments', () => {
  return expectFinishedResult(
    stripIndent`
    display(1);
    display(1, "test");
  `,
    optionEC2,
  ).toEqual(1);
});

test('No error when calling stringify function in with variable arguments', () => {
  return expectFinishedResult(
    stripIndent`
    stringify(1, 2);
    stringify(1, 2, 3);
  `,
    optionEC2,
  ).toEqual('1');
});

test('No error when calling math_max function in with variable arguments', () => {
  return expectFinishedResult(
    stripIndent`
    math_max();
    math_max(1, 2);
    math_max(1, 2, 3);
  `,
    optionEC2,
  ).toEqual(3);
});

test('No error when calling math_min function in with variable arguments', () => {
  return expectFinishedResult(
    stripIndent`
    math_min();
    math_min(1, 2);
    math_min(1, 2, 3);
  `,
    optionEC2,
  ).toEqual(1);
});

test('Error with too many arguments passed to math_sin', () => {
  return expectParsedError(`math_sin(7,8);`, optionEC3).toEqual(
    'Line 1: math_sin: Expected 1 arguments, but got 2.',
  );
});

test('Error with too few arguments passed to rest parameters', () => {
  return expectParsedError(
    stripIndent`
    function rest(a, b, ...c) {}
    rest(1);
  `,
    optionEC3,
  ).toEqual('Line 2: rest: Expected 2 or more arguments, but got 1.');
});

test('Error when redeclaring constant', () => {
  return expectParsedError(
    stripIndent`
    const f = x => x;
    const f = x => x;
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:6)");
});

test('Error when redeclaring constant as variable', () => {
  return expectParsedError(
    stripIndent`
    const f = x => x;
    let f = x => x;
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:4)");
});

test('Error when redeclaring variable as constant', () => {
  return expectParsedError(
    stripIndent`
    let f = x => x;
    const f = x => x;
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:6)");
});

test('Error when redeclaring variable', () => {
  return expectParsedError(
    stripIndent`
    let f = x => x;
    let f = x => x;
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:4)");
});

test('Error when redeclaring function after let', () => {
  return expectParsedError(
    stripIndent`
    let f = x => x;
    function f() {}
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:9)");
});

test('Error when redeclaring function after let --verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
    let f = x => x;
    function f() {}
  `,
    optionEC3,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 9: SyntaxError: Identifier 'f' has already been declared (3:9)
            There is a syntax error in your program
            "
          `);
});

test('Error when redeclaring function after function', () => {
  return expectParsedError(
    stripIndent`
    function f() {}
    function f() {}
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:9)");
});

test('Error when redeclaring function after function --verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
    function f() {}
    function f() {}
  `,
    optionEC3,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 9: SyntaxError: Identifier 'f' has already been declared (3:9)
            There is a syntax error in your program
            "
          `);
});

test('Error when redeclaring function after const', () => {
  return expectParsedError(
    stripIndent`
    const f = x => x;
    function f() {}
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:9)");
});

test('Error when redeclaring function after const --verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
    const f = x => x;
    function f() {}
  `,
    optionEC3,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 9: SyntaxError: Identifier 'f' has already been declared (3:9)
            There is a syntax error in your program
            "
          `);
});

test('Error when redeclaring const after function', () => {
  return expectParsedError(
    stripIndent`
    function f() {}
    const f = x => x;
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:6)");
});

test('Error when redeclaring const after function --verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
    function f() {}
    const f = x => x;
  `,
    optionEC3,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 6: SyntaxError: Identifier 'f' has already been declared (3:6)
            There is a syntax error in your program
            "
          `);
});

test('Error when redeclaring let after function', () => {
  return expectParsedError(
    stripIndent`
    function f() {}
    let f = x => x;
  `,
    optionEC3,
  ).toEqual("Line 2: SyntaxError: Identifier 'f' has already been declared (2:4)");
});

test('Error when redeclaring let after function --verbose', async ({ expect }) => {
  const errStr = await testFailure(
    stripIndent`
    "enable verbose";
    function f() {}
    let f = x => x;
  `,
    optionEC3,
  );
  expect(errStr).toMatchInlineSnapshot(`
            "Line 3, Column 4: SyntaxError: Identifier 'f' has already been declared (3:4)
            There is a syntax error in your program
            "
          `);
});

test('Type error with non boolean in if statement, error line at if statement, not at 1', () => {
  return expectParsedError(
    stripIndent`
    if (
    1
    ) {
      2;
    } else {}
    `,
    optionEC1,
  ).toEqual('Line 1: Expected boolean as condition, got number.');
});

test('Type error with <number> * <nonnumber>, error line at <number>, not <nonnumber>', () => {
  return expectParsedError(
    stripIndent`
    12
    *
    'string';
    `,
    optionEC1,
  ).toEqual('Line 1: Expected number on right hand side of operation, got string.');
});

test.todo('Cascading js errors work properly 1', () => {
  return expectParsedError(
    stripIndent`
    function make_alternating_stream(stream) {
      return pair(head(stream), () => make_alternating_stream(
                                        negate_whole_stream(
                                            stream_tail(stream))));
    }

    function negate_whole_stream(stream) {
        return pair(-head(stream), () => negate_whole_stream(stream_tail(stream)));
    }

    const ones = pair(1, () => ones);
    eval_stream(make_alternating_stream(enum_stream(1, 9)), 10);
    `,
    optionEC3,
  ).toEqual('Line 8: Error: head(xs) expects a pair as argument xs, but encountered null');
});

test('Cascading js errors work properly', () => {
  return expectParsedError(
    stripIndent`
    function h(p) {
      return head(p);
    }

    h(null);
    `,
    optionEC2,
  ).toEqual('Line 2: head: Expected pair, got null.');
});

test('Check that stack is at most 10k in size', { timeout: 20_000 }, () => {
  return expectParsedError(
    stripIndent`
    function f(x) {
      if (x <= 0) {
        return 0;
      } else {
        return 1 + f(x-1);
      }
    }
    f(300000);
  `,
    optionEC,
  ).toEqual(expect.stringMatching(/Maximum call stack size exceeded\n([^f]*f){3}/));
});

test('Cannot overwrite loop variables within a block', () => {
  return expectParsedError(
    stripIndent`
  function test(){
      let z = [];
      for (let x = 0; x < 2; x = x + 1) {
        x = 1;
      }
      return false;
  }
  test();
  `,
    optionEC3,
  ).toEqual(
    'Line 4: Assignment to a for loop variable within the body of the for loop is not allowed.',
  );
});

test(
  'No hoisting of functions. Only the name is hoisted like let and const',
  { timeout: 30_000 },
  () => {
    return expectParsedError(
      stripIndent`
      const v = f();
      function f() {
        return 1;
      }
      v;
    `,
      optionEC,
    ).toEqual('Line 1: Name f declared later in current scope but not yet assigned');
  },
);

test('Error when accessing temporal dead zone', { timeout: 30_000 }, () => {
  return expectParsedError(
    stripIndent`
    const a = 1;
    function f() {
      display(a);
      const a = 5;
    }
    f();
    `,
    optionEC,
  ).toEqual('Line 3: Name a declared later in current scope but not yet assigned');
});

test(
  'In a block, every going-to-be-defined variable in the block cannot be accessed until it has been defined in the block.',
  { timeout: 30_000 },
  () => {
    return expectParsedError(
      stripIndent`
      const a = 1;
      {
        a + a;
        const a = 10;
      }
    `,
      optionEC,
    ).toEqual('Line 3: Name a declared later in current scope but not yet assigned');
  },
);

test('Shadowed variables may not be assigned to until declared in the current scope', () => {
  return expectParsedError(
    stripIndent`
  let variable = 1;
  function test(){
    variable = 100;
    let variable = true;
    return variable;
  }
  test();
  `,
    optionEC3,
  ).toEqual('Line 3: Name variable declared later in current scope but not yet assigned');
});

test('Assignment before a let declaration in the same scope reports the temporal dead zone', () => {
  return expectParsedError(
    stripIndent`
    x = 2;
    let x = 1;
    x;
    `,
    optionEC3,
  ).toEqual('Line 1: Name x declared later in current scope but not yet assigned');
});

test('Assignment before a const declaration still reports a constant assignment', () => {
  return expectParsedError(
    stripIndent`
    x = 2;
    const x = 1;
    x;
    `,
    optionEC3,
  ).toEqual('Line 1: Cannot assign new value to constant x.');
});
