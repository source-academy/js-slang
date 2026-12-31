import mapValues from 'lodash/mapValues';

import type { Context } from '../../types';
import { wrapUnsafe } from '../../utils/operators';
import { ModuleInternalError, ModuleNotFoundError } from '../errors';
import type { ImportLoadingOptions, ModuleInfo } from '../moduleTypes';

/**
 * Loads the modules that a program imports into `context.nativeStorage.loadedModules`, with the
 * `moduleImporter` of the host. Without one, no module is found.
 */
export default async function loadModules(
  modulesToImport: Record<string, ModuleInfo>,
  context: Context,
  { moduleImporter }: Partial<ImportLoadingOptions> = {},
) {
  const loaded = await Promise.all(
    Object.values(modulesToImport).map(async ({ name, node }) => {
      if (!moduleImporter) throw new ModuleNotFoundError(name, node);

      try {
        const bundle = mapValues(await moduleImporter(name), (value, key) => {
          if (typeof value !== 'function') return value;

          return wrapUnsafe(
            value as (...args: any[]) => any,
            undefined,
            value.name ?? key, // Ensure that names are provided if forgotten
            `function ${value.name} {\n\t[Function from ${name}\n\tImplementation hidden]\n}`,
            name,
          );
        });
        return [name, bundle] as const;
      } catch (error) {
        console.error(`Internal error while loading module ${name}:`, error);
        throw new ModuleInternalError(name, error, node);
      }
    }),
  );
  context.nativeStorage.loadedModules = Object.fromEntries(loaded);
}
