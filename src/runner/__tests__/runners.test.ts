import { describe, expect, it, test } from 'vitest';
import { parseError, runInContext } from '../..';
import type { SourceError } from '../../errors/base';
import { UndefinedVariableError } from '../../errors/errors';
import { Chapter } from '../../langs';
import { FatalSyntaxError } from '../../parser/errors';
import { locationDummyNode } from '../../utils/ast/astCreator';
import { expectFinishedResult, expectParsedError, testSuccess } from '../../utils/testing';
import { assertFinishedResultValue } from '../../utils/testing/misc';
import { mockContext } from '../../utils/testing/mocks';
import { htmlErrorHandlingScript } from '../htmlRunner';

interface CodeSnippetTestCase {
  name: string;
  snippet: string;
  value: any;
  errors: SourceError[];
}

const JAVASCRIPT_CODE_SNIPPETS_NO_ERRORS: CodeSnippetTestCase[] = [
  {
    name: 'LITERAL OBJECT',
    snippet: `
          const sourceLanguage = {
              chapter: 1,
              variant: "default",
              displayName: "Source 1"
          }
          sourceLanguage["displayName"];
          `,
    value: 'Source 1',
    errors: [],
  },
  {
    name: 'OOP',
    snippet: `
          class Rectangle {
              constructor(height, width) {
                this.height = height;
                this.width = width;
              }
          }
          const rect1 = new Rectangle(1080, 1920);
          rect1.height;
          `,
    value: 1080,
    errors: [],
  },
  {
    name: 'ARRAY MAP',
    snippet: `
          [1,2,3,4].map(num => num + 1);
          `,
    value: [2, 3, 4, 5],
    errors: [],
  },
  {
    name: 'ARRAY FILTER',
    snippet: `
          [1,2,3,4].filter(num => num > 2);
          `,
    value: [3, 4],
    errors: [],
  },
  {
    name: 'TRY CATCH',
    snippet: `
            let a = 0;
            try {
              nonExistentFunction();
            } catch (error) {
              // catch error
            } finally {
              a++;
            }
            a;
           `,
    value: 1,
    errors: [],
  },
  {
    name: 'DEFAULT ARGS',
    snippet: `
      function f(x, y = 0) { return x + y; }
      f(5);
    `,
    value: 5,
    errors: [],
  },
];

const JAVASCRIPT_CODE_SNIPPETS_ERRORS: CodeSnippetTestCase[] = [
  {
    name: 'UNDEFINED VARIABLE',
    snippet: `
          const a = b;
          `,
    value: undefined,
    errors: [new UndefinedVariableError('b', locationDummyNode(2, 20, 'source'))],
  },
  {
    name: 'SYNTAX ERROR',
    snippet: `function(){}`,
    value: undefined,
    errors: [
      new FatalSyntaxError(
        { start: { line: 1, column: 8 }, end: { line: 1, column: 9 }, source: undefined },
        'SyntaxError: Unexpected token (1:8)',
      ),
    ],
  },
  {
    name: 'REFERENCE ERROR',
    snippet: `
            function h() {
              g();
            }
            h();
            `,
    value: undefined,
    errors: [new UndefinedVariableError('g', locationDummyNode(3, 14, 'source'))],
  },
];

// FullJS Unit Tests

test('Source builtins are accessible in fullJS program', async () => {
  const fullJSProgram: string = `parse('head(list(1,2,3));');`;
  await testSuccess(fullJSProgram, Chapter.FULL_JS);
});

test('Simulate fullJS REPL', async () => {
  const fullJSContext = mockContext(Chapter.FULL_JS);
  const replStatements: [string, any][] = [
    ['const x = 1;', undefined],
    ['x;', 1],
    ['const y = x + 1;', undefined],
    ['y;', 2],
  ];

  for (const replStatement of replStatements) {
    const [statement, expectedResult] = replStatement;
    const result = await runInContext(statement, fullJSContext);
    assertFinishedResultValue(result, expectedResult);
    expect(fullJSContext.errors).toStrictEqual([]);
  }
});

describe('Native javascript programs are valid in fullJSRunner', () => {
  it.each(JAVASCRIPT_CODE_SNIPPETS_NO_ERRORS.map(({ name, ...tc }) => [name, tc]))(
    `%s`,
    (_, { snippet, value }) => {
      return expectFinishedResult(snippet, Chapter.FULL_JS).toEqual(value);
    },
  );
});

describe('Error locations are handled well in fullJS', () => {
  it.each(JAVASCRIPT_CODE_SNIPPETS_ERRORS.map(({ name, ...tc }) => [name, tc]))(
    `%s`,
    (_, { snippet, errors }) => {
      const expected = parseError(errors);
      return expectParsedError(snippet, Chapter.FULL_JS).toEqual(expected);
    },
  );
});

// HTML Unit Tests

test('Error handling script is injected in HTML code', () => {
  const htmlDocument = '<p>Hello World!</p>';
  return expectFinishedResult(htmlDocument, Chapter.HTML).toStrictEqual(
    htmlErrorHandlingScript + htmlDocument,
  );
});
