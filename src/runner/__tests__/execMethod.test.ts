import { beforeEach, describe, expect, test, vi } from 'vitest';
import { runCode } from '../../utils/testing';
import { parseError } from '../..';
import { Chapter } from '../../langs';
import type { ExecutionMethod } from '../../types';
import { getChapterName, objectKeys } from '../../utils/misc';
import { wrapWithSkipAndOnly } from '../../utils/testing/misc';
import { mockContext } from '../../utils/testing/mocks';
import * as validator from '../../validator/validator';
import runners, { type RunnerTypes } from '../sourceRunner';
import type { Runner } from '../types';

vi.spyOn(validator, 'validateProgram');

vi.mock(import('../sourceRunner'), async importOriginal => {
  const { default: actualRunners } = await importOriginal();

  return {
    default: Object.keys(actualRunners).reduce(
      (res, key) => {
        const mockRunner: Runner = (_, context) =>
          Promise.resolve({
            status: 'finished',
            value: '',
            context,
          });

        return {
          ...res,
          [key]: vi.fn(mockRunner),
        };
      },
      {} as typeof runners,
    ),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});

interface TestCase {
  chapter?: Chapter;
  code?: string;
  /**
   * Set this to simulate the options having
   * a specific execution method set
   */
  optionMethod?: ExecutionMethod;
  /**
   * Which runner was expected to be called
   */
  expectedRunner: RunnerTypes;

  /**
   * Should the runner have evaluated the prelude?
   */
  expectedPrelude: boolean;

  /**
   * Should the validator have been called?
   */
  expectedValidate: boolean;

  timeout?: number;
}

const sourceCases: TestCase[] = [
  {
    chapter: Chapter.SOURCE_1,
    expectedRunner: 'transpiler',
    expectedPrelude: true,
    expectedValidate: true,
  },
  {
    chapter: Chapter.SOURCE_2,
    expectedRunner: 'transpiler',
    expectedPrelude: true,
    expectedValidate: true,
  },
  {
    chapter: Chapter.SOURCE_3,
    expectedRunner: 'transpiler',
    expectedPrelude: true,
    expectedValidate: true,
  },
  {
    chapter: Chapter.SOURCE_4,
    expectedRunner: 'transpiler',
    expectedPrelude: true,
    expectedValidate: true,
  },
];

// These JS cases never evaluate a prelude,
// nor ever have verbose errors enabled
const fullJSCases: Chapter[] = [Chapter.FULL_JS];

type TestObject = {
  code: string;
  chapter: Chapter;
  expectedPrelude: boolean;
  expectedValidate: boolean;
  expectedRunner: RunnerTypes;
  optionMethod?: ExecutionMethod;
};

function expectCalls(count: number, expected: RunnerTypes) {
  const calledRunner = objectKeys(runners).find(runner => {
    const { calls } = vi.mocked(runners[runner]).mock;
    return calls.length > 0;
  });

  switch (calledRunner) {
    case undefined:
      expect.fail(`Expected ${expected} to be called ${count} times, but no runners were called`);
    case expected: {
      expect(runners[expected]).toHaveBeenCalledTimes(count);
      return vi.mocked(runners[expected]).mock.calls;
    }
    default: {
      const callCount = vi.mocked(runners[calledRunner]).mock.calls.length;
      expect.fail(
        `Expected ${expected} to be called ${count} times, but ${calledRunner} was called ${callCount} times`,
      );
    }
  }
}

async function caseTester({
  code,
  chapter,
  optionMethod,
  expectedPrelude,
  expectedRunner,
  expectedValidate,
}: TestObject) {
  const context = mockContext(chapter);
  // Check if the prelude is null before execution
  // because the prelude gets set to null if it wasn't before
  const shouldPrelude = expectedPrelude && context.prelude !== null;
  const options =
    optionMethod === undefined
      ? undefined
      : {
          executionMethod: optionMethod,
        };

  await runCode(code, context, options);

  if (context.errors.length > 0) {
    console.log(parseError(context.errors));
  }

  expect(context.errors.length).toEqual(0);

  if (shouldPrelude) {
    // If the prelude was to be evaluated and the prelude is not null,
    // the runner should be called twice
    const [call0, call1] = expectCalls(2, expectedRunner);

    // First with isPrelude true
    expect(call0[2].isPrelude).toEqual(true);

    // and then with isPrelude false
    expect(call1[2].isPrelude).toEqual(false);

    // If the validator is to be called, then it should've been called
    // with both the user program and the prelude
    expect(validator.validateProgram).toHaveBeenCalledTimes(expectedValidate ? 2 : 1);
  } else {
    // If not, the runner should only have been called once
    const [call0] = expectCalls(1, expectedRunner);

    // with isPrelude false
    expect(call0[2].isPrelude).toEqual(false);

    // If the validator is to be called, then it should've been called
    // with just the user program
    expect(validator.validateProgram).toHaveBeenCalledTimes(expectedValidate ? 1 : 0);
  }
}

const testCases = wrapWithSkipAndOnly(
  'describe',
  function (desc: string, cases: TestCase[], timeout?: number) {
    this(desc, () => {
      const testEach = test.each(
        cases.map(({ code, chapter, ...tc }, i) => {
          chapter = chapter ?? Chapter.SOURCE_1;
          const chapterName = getChapterName(chapter);
          const desc = `${i + 1}. Testing ${chapterName}, expected ${tc.expectedRunner} runner`;
          code = code ?? '';

          return [desc, { code, chapter, ...tc }];
        }),
      );
      if (timeout !== undefined) {
        return testEach('%s', { timeout }, async (_, to) => caseTester(to));
      }
      return testEach('%s', async (_, to) => caseTester(to));
    });
  },
);

describe('Ensure that the correct runner is used for the given evaluation context and settings', () => {
  testCases('Test regular source cases', sourceCases);

  testCases(
    'Test FullJS cases',
    fullJSCases.map((chapter): TestCase => ({
      chapter,
      expectedPrelude: false,
      expectedRunner: 'fulljs',
      expectedValidate: false,
    })),
    10_000,
  );

  test('verbose errors and debugger statements do not change the runner', () =>
    caseTester({
      code: '"enable verbose"; debugger; 0;',
      chapter: Chapter.SOURCE_4,
      expectedPrelude: true,
      expectedRunner: 'transpiler',
      expectedValidate: true,
    }));

  test('optionMethod selects the cse-machine runner', () =>
    caseTester({
      code: '0;',
      optionMethod: 'cse-machine',
      chapter: Chapter.SOURCE_4,
      expectedPrelude: true,
      expectedRunner: 'cse-machine',
      expectedValidate: true,
    }));
});
