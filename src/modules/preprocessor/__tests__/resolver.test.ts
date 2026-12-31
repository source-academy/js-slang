import { expect, it, test } from 'vitest';
import resolveFile, { type ImportResolutionOptions } from '../resolver';

const resolveModule = (
  fromPath: string,
  toPath: string,
  pred: (p: string) => boolean,
  options: ImportResolutionOptions,
) => resolveFile(fromPath, toPath, p => Promise.resolve(pred(p) ? '' : undefined), options);

it('Returns false and resolved path of source file when resolution fails', () => {
  return expect(
    resolveModule('/', './a', () => false, {
      extensions: ['js'],
    }),
  ).resolves.toBeUndefined();
});

it('Will resolve extensions', () => {
  const mockResolver = (p: string) => p === '/a.ts';

  return expect(
    resolveModule('/', '/a', mockResolver, {
      extensions: ['js', 'ts'],
    }),
  ).resolves.toMatchObject({
    type: 'local',
    absPath: '/a.ts',
    contents: '',
  });
});

it('Will not resolve if the corresponding options are given as false', () => {
  const mockResolver = (p: string) => p === '/a.js';
  return expect(
    resolveModule('/', './a', mockResolver, {
      extensions: null,
    }),
  ).resolves.toBeUndefined();
});

it('Takes a path that is not relative or absolute for a module', () => {
  return expect(
    resolveModule('/', 'unknown_module', () => true, { extensions: ['js'] }),
  ).resolves.toEqual({ type: 'source', name: 'unknown_module' });
});

test('Resolving an absolute path from a local module', () => {
  return expect(
    resolveFile(
      './dir0/dir1/a.js',
      '/b.js',
      p =>
        Promise.resolve(
          {
            '/b.js': 'contents',
          }[p],
        ),
      {
        extensions: null,
      },
    ),
  ).resolves.toMatchObject({
    type: 'local',
    contents: 'contents',
    absPath: '/b.js',
  });
});
