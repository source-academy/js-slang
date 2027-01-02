import type es from 'estree';
import type { ImportAnalysisOptions } from './preprocessor/analyzer';
import type { LinkerOptions } from './preprocessor/linker';

/**
 * Represents a {@link es.Node|Node} that refers to an import "source".
 */
export type ModuleDeclarationWithSource =
  es.ImportDeclaration | es.ExportNamedDeclaration | es.ExportAllDeclaration;

/** A module that a program imports, and the first declaration that imports it. */
export interface ModuleInfo {
  name: string;
  node?: ModuleDeclarationWithSource;
}

export type LoadedBundle = {
  [name: string]: unknown;
};

export type ModuleImporter = (name: string) => Promise<LoadedBundle>;

export interface ImportLoadingOptions {
  /** How the host loads a module. */
  moduleImporter?: ModuleImporter;
}

export type ImportOptions = ImportLoadingOptions & ImportAnalysisOptions & LinkerOptions;

export type SourceFiles = Partial<Record<string, string>>;
export type FileGetter = (p: string) => Promise<string | undefined>;
