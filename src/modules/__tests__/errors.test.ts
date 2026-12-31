import { describe, expect, test } from 'vitest';
import { ErrorSeverity, ErrorType } from '../../errors/base';
import { ModuleNotFoundError } from '../errors';

describe(ModuleNotFoundError, () => {
  test('properties', () => {
    const error = new ModuleNotFoundError('module0');

    expect(error.type).toEqual(ErrorType.IMPORT);
    expect(error.severity).toEqual(ErrorSeverity.ERROR);
    expect(error.explain()).toEqual("Module 'module0' not found.");
  });
});
