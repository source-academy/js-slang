import { parse } from 'acorn';
import { generate } from 'astring';
import { describe, expect, test } from 'vitest';
import createContext from '../../createContext';
import { Chapter } from '../../langs';
import { getSteps } from '../steppers';

function run(code: string) {
  const program = parse(code, { ecmaVersion: 10 });
  const steps = getSteps(program, createContext(Chapter.SOURCE_2), { stepLimit: 100 });
  const [before, end] = steps.slice(-2);
  return {
    result: generate(end.ast).trim(),
    explanation: before.markers?.[0].explanation,
  };
}

describe('builtins given a function, a pair or nothing', () => {
  test.each([
    ['is_undefined(x => x);', 'false;'],
    ['is_undefined(pair(1, 2));', 'false;'],
    ['is_undefined(head);', 'false;'],
    ['const f = x => {}; is_undefined(f(1));', 'true;'],
    ['const f = x => {}; is_string(f(1));', 'false;'],
    ['stringify(pair(1, 2));', '"[1, 2]";'],
    ['stringify(x => x);', '"x => x";'],
  ])('%s', (code, result) => {
    expect(run(code).result).toBe(result);
  });

  test.each([
    ['char_at(1, 0);', 'char_at: Expected string, got 1.'],
    ['char_at("a", "0");', 'char_at: Expected number, got "0".'],
    ['parse_int(1, 2);', 'parse_int: Expected string, got 1.'],
  ])('%s gets the evaluation stuck', (code, message) => {
    expect(run(code).explanation).toContain(message);
  });
});
