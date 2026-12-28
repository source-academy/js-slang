import { describe, expect, test } from 'vitest';
import { getAllOccurrencesInScope } from '..';

describe('bodies that are not blocks, as in code that is being typed', () => {
  test.each([
    ['if (a) { a; } else a;', ['2:4', '2:9', '2:19']],
    ['if (a) while (a) { a; }', ['2:4', '2:14', '2:19']],
    ['while (a) for (;;) { a; }', ['2:7', '2:21']],
    ['if (a) f(a => a);', ['2:4']],
  ])('%s', (statement, uses) => {
    const occurrences = getAllOccurrencesInScope(`const a = 1;\n${statement}`, {
      line: 1,
      column: 6,
    });

    expect(occurrences.map(({ start }) => `${start.line}:${start.column}`)).toEqual([
      '1:6',
      ...uses,
    ]);
  });
});
