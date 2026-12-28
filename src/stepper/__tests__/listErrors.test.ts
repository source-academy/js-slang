import { parse } from 'acorn';
import { describe, expect, test } from 'vitest';
import createContext from '../../createContext';
import { Chapter } from '../../langs';
import { getSteps } from '../steppers';

describe('head and tail of a value that is not a pair', () => {
  test.each([
    ['head(1);', 'head: Expected pair, got 1.'],
    ['tail(null);', 'tail: Expected pair, got null.'],
    ['head(x => x);', 'head: Expected pair, got x => x.'],
  ])('%s gets the evaluation stuck', (code, message) => {
    const program = parse(code, { ecmaVersion: 10 });
    const steps = getSteps(program, createContext(Chapter.SOURCE_2), { stepLimit: 100 });
    const [error, end] = steps.slice(-2).map(step => step.markers?.[0].explanation);

    expect(error).toContain(message);
    expect(end).toBe('Evaluation stuck');
  });
});
