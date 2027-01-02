# Modules Terminology

A "module" in the context of a Source program refers to two kinds of modules: 'local' and 'source'
modules, analagous to how in regular Javascript there are local and node modules.

The preprocessor mainly handles loading local modules. A source module is loaded by the
`moduleImporter` that the host gives in the import options: the Conductor evaluators use the one in
`src/conductor/modules/conductorBundleImporter.ts`, which gets modules from Conductor module
plugins. Without an importer, no source module is found.
