import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { FullJSEvaluator } from '..';

function setUp(files: Record<string, string> = {}) {
  const output: string[] = [];
  const errors: { message: string }[] = [];
  const evaluator = new FullJSEvaluator({
    sendOutput: (message: string) => output.push(message),
    sendError: (error: { message: string }) => errors.push(error),
    sendResult: () => {},
    tryRequestInput: () => undefined,
    requestFile: (path: string) => Promise.resolve(files[path]),
    requestChunk: () => Promise.resolve(''),
    updateStatus: () => {},
    registerPlugin: () => ({ resetRun: () => {} }),
    hostLoadPlugin: () => Promise.resolve(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  const run = async (chunk: string) => String(await evaluator.evaluateChunk(chunk));
  return { evaluator, run, output, errors };
}

describe('FullJSEvaluator', () => {
  // The autocomplete plugin starts an interval when it is constructed
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('runs JavaScript that no sublanguage allows, across chunks', async () => {
    const { run, errors } = setUp();
    await run('class A { constructor() { this.x = 2; } }\nvar y = 40;');
    expect(await run('new A().x + y;')).toBe('42');
    expect(errors).toEqual([]);
  });

  test('predeclares the library of JavaScript §4', async () => {
    const { run, output } = setUp();
    expect(await run('display("hi"); head(map(x => x * 2, list(21)));')).toBe('42');
    expect(output).toEqual(['"hi"']);
  });

  test('writes a value out as display does', async () => {
    const { run, output } = setUp();
    expect(await run('"a";')).toBe('"a"');
    expect(await run('x => x;')).toBe('x => x');
    const promise = await run('const p = new Promise(resolve => resolve("done"));\np;');
    await run('display(p);');
    expect(promise).toBe(output[0]);
    expect(promise).not.toContain('done');
  });

  test('writes an object without a prototype', async () => {
    const { run, errors } = setUp();
    expect(await run('Object.create(null);')).toBe('{}');
    expect(errors).toEqual([]);
  });

  test('sends a result that can be posted to the host', async () => {
    const { evaluator } = setUp();
    const result = await evaluator.evaluateChunk('(function f() {});');
    expect(String(structuredClone(result))).toContain('function f()');
  });

  test('imports another file', async () => {
    const { evaluator, errors } = setUp({ '/playground/a.js': 'export const a = 42;' });
    const result = await evaluator.evaluateFile(
      '/playground/program.js',
      'import { a } from "./a.js";\na;',
    );
    expect(String(result)).toBe('42');
    expect(errors).toEqual([]);
  });

  test('reports an error that the program throws', async () => {
    const { run, errors } = setUp();
    await run('null.x;');
    expect(errors.length).toBe(1);
    expect(errors[0].message).toContain('TypeError');
  });
});
