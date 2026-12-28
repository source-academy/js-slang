import { describe, expect, test } from 'vitest';
import { getAllOccurrencesInScope, getScope } from '..';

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

  test.each(['if (true) a => a', 'if (true) {} else a => a', 'while (true) a => a'])(
    'the scope around an arrow function that is all of a body: %s',
    statement => {
      const scope = getScope(`const a = 1;\n${statement}`, { line: 1, column: 6 });

      for (const { start, end } of scope) {
        expect(end.line > start.line || end.column >= start.column).toBe(true);
      }
      expect(scope).toHaveLength(2);
    },
  );
});
