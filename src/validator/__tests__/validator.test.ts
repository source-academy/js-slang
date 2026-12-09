import { test } from 'vitest';

import { Chapter } from '../../langs';
import { stripIndent } from '../../utils/formatters';
import { expectParsedError } from '../../utils/testing';

test('for loop variable cannot be reassigned', () => {
  const code = stripIndent`
    for (let i = 0; i < 10; i = i + 1) {
      i = 10;
    }
  `;
  return expectParsedError(code, { chapter: Chapter.SOURCE_4 }).toEqual(
    'Line 2: Assignment to a for loop variable within the body of the for loop is not allowed.',
  );
});

test('for loop variable cannot be reassigned in closure', () => {
  const code = stripIndent`
    for (let i = 0; i < 10; i = i + 1) {
      function f() {
        i = 10;
      }
    }
  `;
  return expectParsedError(code, { chapter: Chapter.SOURCE_4 }).toEqual(
    'Line 3: Assignment to a for loop variable within the body of the for loop is not allowed.',
  );
});
