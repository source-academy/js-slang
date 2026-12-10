import type { ModuleContext } from './moduleTypes';

/**
 * Checks if the given string refers to a Source module instead of a local module
 */
export const isSourceModule = (path: string) => !path.startsWith('.') && !path.startsWith('/');

/**
 * Creates an empty module contexts object
 */
export const createEmptyModuleContexts = () =>
  new Proxy({} as Record<string, ModuleContext>, {
    get: (obj, prop) => {
      if (typeof prop !== 'string') return undefined;

      if (!(prop in obj)) {
        obj[prop] = {
          state: null,
          tabs: null,
        };
      }

      return obj[prop];
    },
  });
