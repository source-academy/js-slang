import { describe, expect, test } from 'vitest';
import { Chapter } from '../../langs';
import { testFailure } from '../../utils/testing';

describe.each([Chapter.SOURCE_1, Chapter.SOURCE_4])('await in chapter %s', chapter => {
  test.each(['await 1;', 'function f() { return await 1; }'])('%s', code => {
    return expect(testFailure(code, { chapter })).resolves.toContain("'await' is not allowed.");
  });
});
