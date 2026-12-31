import { posix as posixPath } from 'path';
import type { FileGetter } from '../moduleTypes';
import { isSourceModule } from '../utils';

/**
 * Options for resolving modules given a path
 */
export interface ImportResolutionOptions {
  /**
   * If `null`, the resolver will only match exact files
   * Otherwise, the resolver will first try to match an exact path,
   * then paths ending with the given extensions
   *
   * For the given path: `./a`, `null` will only match `./a`
   * Otherwise, providing an array like :`['js', 'ts']` will try
   * match `./a`, `./a.js` and then `./a.ts`
   */
  extensions: string[] | null;
}

export const defaultResolutionOptions: ImportResolutionOptions = {
  extensions: ['js'],
};

export type ResolverResult =
  | { type: 'source'; name: string }
  | {
      type: 'local';
      absPath: string;
      contents: string;
    };

/**
 * Resolve a relative module path to an absolute path.
 */
export default async function resolveFile(
  fromPath: string,
  toPath: string,
  fileGetter: FileGetter,
  options: Partial<ImportResolutionOptions> = defaultResolutionOptions,
): Promise<ResolverResult | undefined> {
  // Whether there is such a module is for the host to say, when it loads it
  if (isSourceModule(toPath)) {
    return { type: 'source', name: toPath };
  }

  const absPath = posixPath.resolve(fromPath, '..', toPath);
  let contents: string | undefined = await fileGetter(absPath);

  if (contents !== undefined) {
    return {
      type: 'local',
      absPath,
      contents,
    };
  }

  if (options.extensions) {
    for (const ext of options.extensions) {
      const extPath = `${absPath}.${ext}`;
      contents = await fileGetter(extPath);

      if (contents !== undefined) {
        return {
          type: 'local',
          absPath: extPath,
          contents,
        };
      }
    }
  }

  return undefined;
}
