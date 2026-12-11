import { describe, expect, test, vi } from 'vitest';
import {
  createTestContext,
  expectFinishedResult,
  expectParsedError,
  testFailure,
  testSuccess,
} from '..';
import * as main from '../../..';
import * as runner from '../../../runner';
import { Chapter } from '../../../langs';
import { processTestOptions } from '../misc';
import type { TestOptions } from '../types';

const mockedRunFiles = vi.spyOn(runner, 'runFiles');

function mockEvalSuccess(value: any = 0) {
  mockedRunFiles.mockResolvedValueOnce({
    value,
    context: {} as main.Context,
    status: 'finished',
  });
}

function mockEvalFailure() {
  mockedRunFiles.mockResolvedValueOnce({
    status: 'error',
    context: {} as main.Context,
  });
}

describe(processTestOptions, () => {
  const options: [string, TestOptions, TestOptions][] = [
    ['Chapter Number is a valid TestOption', Chapter.SOURCE_4, { chapter: Chapter.SOURCE_4 }],
    [
      'Specifying chapter number in options object',
      { chapter: Chapter.SOURCE_4 },
      { chapter: Chapter.SOURCE_4 },
    ],
    ['Empty options object is valid', {}, {}],
  ];
  test.each(options)('%s', (_, value, expected) => {
    expect(processTestOptions(value)).toEqual(expected);
  });
});

describe(createTestContext, () => {
  test('Providing no test options runs Source 1', () => {
    const context = createTestContext();
    expect(context.chapter).toEqual(Chapter.SOURCE_1);
  });

  test('Providing empty test options runs Source 1', () => {
    const context = createTestContext({});
    expect(context.chapter).toEqual(Chapter.SOURCE_1);
  });

  test('Providing a chapter runs that chapter', () => {
    const context = createTestContext(Chapter.SOURCE_3);
    expect(context.chapter).toEqual(Chapter.SOURCE_3);
  });

  test('Providing a chapter in the options object runs that chapter', () => {
    const context = createTestContext({ chapter: Chapter.SOURCE_4 });
    expect(context.chapter).toEqual(Chapter.SOURCE_4);
  });
});

describe('Test testing functions', () => {
  test('Test testSuccess resolves on evaluation success', () => {
    mockEvalSuccess();
    return expect(testSuccess('').then(({ result: { value } }) => value)).resolves.toEqual(0);
  });

  test('Test testSuccess rejects on evaluation failure', () => {
    mockEvalFailure();
    return expect(testSuccess('')).rejects.toThrow();
  });

  test('Test testFailure resolves on evaluation failure', () => {
    mockEvalFailure();
    return expect(testFailure('')).resolves.toEqual('');
  });

  test('Test testFailure rejects on evaluation success', () => {
    mockEvalSuccess();
    return expect(testFailure('')).rejects.toThrow();
  });
});

describe('Test expect functions', () => {
  test('Test expectFinishedResult resolves on evaluation success', () => {
    mockEvalSuccess();
    return expectFinishedResult('').toEqual(0);
  });

  test('Test expectFinishedResult rejects on evaluation failure', () => {
    mockEvalFailure();
    return expect(expectFinishedResult('').toEqual(0)).rejects.toThrow();
  });

  test('Test expectParsedError rejects on evaluation success', () => {
    mockEvalSuccess();
    return expect(expectParsedError('').toEqual('')).rejects.toThrow();
  });

  test('Test expectParsedError resolves on evaluation failure', () => {
    mockEvalFailure();
    return expectParsedError('').toEqual('');
  });
});

describe('Extra test results', () => {
  test('Test context contains the extra results', () => {
    const context = createTestContext();
    expect('displayResult' in context).toEqual(true);
    expect('alertResult' in context).toEqual(true);
    expect('visualiseListResult' in context).toEqual(true);
    expect('promptResult' in context).toEqual(true);
  });

  test('Calling display actually adds to displayResult', async () => {
    const {
      context: { displayResult },
    } = await testSuccess(`display("hi"); display("bye");`);
    expect(displayResult).toMatchObject(['"hi"', '"bye"']);
  });

  test('Calling alert actually adds to alertResult', async () => {
    const {
      context: { alertResult },
    } = await testSuccess(`alert("hi"); alert("bye");`, Chapter.LIBRARY_PARSER);
    expect(alertResult).toMatchObject(['hi', 'bye']);
  });

  test('Calling draw_data actually adds to visualizeList', async () => {
    const {
      context: { visualiseListResult },
    } = await testSuccess(`draw_data(list(1, 2));`, Chapter.SOURCE_2);
    expect(visualiseListResult).toMatchInlineSnapshot(`
      Array [
        Array [
          Array [
            1,
            Array [
              2,
              null,
            ],
          ],
        ],
      ]
    `);
  });

  // Regression test for #2078: draw_data is variadic, but its implementation used to forward only
  // its first argument to visualiseList, silently dropping the rest.
  test('Calling draw_data with multiple arguments forwards all of them', async () => {
    const {
      context: { visualiseListResult },
    } = await testSuccess(`draw_data(1, "two", list(3));`, Chapter.SOURCE_2);
    expect(visualiseListResult).toMatchInlineSnapshot(`
      Array [
        Array [
          1,
          "two",
          Array [
            3,
            null,
          ],
        ],
      ]
    `);
  });
});
