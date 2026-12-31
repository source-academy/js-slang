import { ModuleLoaderRunnerPlugin } from '@sourceacademy/runner-module-loader';

import type { LoadedBundle, ModuleImporter } from '../../modules/moduleTypes';

import { moduleToSource } from './moduleInterop';
import type { SourceDataHandler } from './SourceDataHandler';

/**
 * A `moduleImporter` (see `IOptions.importOptions`) backed by a Conductor module plugin, whose
 * exports arrive over `IDataHandler`.
 *
 * `dh` is one `SourceDataHandler`, shared with the evaluator's own `ModuleLoaderRunnerPlugin`
 * registration — see `SourceEvaluator.ts`. It must be the *same* instance: every `TypedValue`
 * received here was allocated in that handler's own identifier tables, and a *different*
 * `SourceDataHandler` would reject them as dangling.
 */
export function createConductorBundleImporter(dh: SourceDataHandler): ModuleImporter {
  return async moduleName => {
    if (!ModuleLoaderRunnerPlugin.instance) {
      throw new Error(
        `Cannot import "${moduleName}": no module loader is registered on this evaluator.`,
      );
    }

    const modulePlugin = await ModuleLoaderRunnerPlugin.instance.requestModule(moduleName);

    const loadedBundle: LoadedBundle = {};
    for (const { symbol, value } of modulePlugin.exports) {
      loadedBundle[symbol] = await moduleToSource(dh, value, symbol);
    }

    return loadedBundle;
  };
}
