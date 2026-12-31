import type { LoadedBundle } from '../../modules/moduleTypes';

/** The modules that tests can import. */
export function testModuleImporter(name: string): Promise<LoadedBundle> {
  const bundle = { foo: () => 'foo', bar: () => 'bar' };
  switch (name) {
    case 'another_module':
      return Promise.resolve(bundle);
    case 'one_module':
    case 'other_module':
      return Promise.resolve({ ...bundle, default: () => 'def' });
    default:
      return Promise.reject(new Error(`Unknown module: ${name}`));
  }
}
