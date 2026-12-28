import { parse } from 'acorn';
import { generate } from 'astring';
import { describe, expect, test } from 'vitest';
import createContext from '../../createContext';
import { Chapter } from '../../langs';
import { getSteps } from '../steppers';

describe('list functions that are written in Source', () => {
  test.each([
    ['equal(list(1, 2), list(1, 2));', 'true;'],
    ['length(list(1, 2));', '2;'],
    ['head(build_list(x => x, 2));', '0;'],
    ['for_each(x => x, list(1));', 'true;'],
    ['list_to_string(list(1));', '"[1,null]";'],
    ['head(append(list(1), list(2)));', '1;'],
    ['head(reverse(list(1, 2)));', '2;'],
    ['head(member(2, list(1, 2)));', '2;'],
    ['head(remove(1, list(1, 2)));', '2;'],
    ['is_null(remove_all(1, list(1, 1)));', 'true;'],
    ['head(enum_list(1, 2));', '1;'],
    ['list_ref(list(1, 2), 1);', '2;'],
    ['head(map(x => x + 1, list(1)));', '2;'],
    ['head(filter(x => x > 1, list(1, 2)));', '2;'],
    ['accumulate((x, y) => x + y, 0, list(1, 2));', '3;'],
  ])('%s', (code, result) => {
    const program = parse(code, { ecmaVersion: 10 });
    const steps = getSteps(program, createContext(Chapter.SOURCE_2), { stepLimit: 1000 });

    expect(generate(steps[steps.length - 1].ast).trim()).toContain(result.slice(0, -1));
  });
});
