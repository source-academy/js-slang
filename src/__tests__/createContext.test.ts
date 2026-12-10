import { beforeEach, describe, expect, test, vi } from 'vitest';
import { defaultBuiltIns } from '../createContext';
import { expectFinishedResult } from '../utils/testing';

const defaultRawDisplay = vi.spyOn(defaultBuiltIns, 'rawDisplay').mockImplementation(() => {});
const defaultPrompt = vi.spyOn(defaultBuiltIns, 'prompt');
const defaultAlert = vi.spyOn(defaultBuiltIns, 'alert');

beforeEach(() => {
  defaultRawDisplay.mockClear();
  defaultPrompt.mockClear();
  defaultAlert.mockClear();
});

describe('importing builtins', () => {
  test('default builtins are used when no custom builtins are provided', async () => {
    await expectFinishedResult('display(1);', { testBuiltins: defaultBuiltIns }).resolves.toEqual(
      1,
    );
    expect(defaultRawDisplay).toHaveBeenCalledOnce();
  });

  test('custom builtins are used when provided', async () => {
    const customDisplay = vi.fn(x => x);
    await expectFinishedResult('display(1);', {
      testBuiltins: {
        rawDisplay: customDisplay,
      },
    }).resolves.toEqual(1);

    expect(customDisplay).toHaveBeenCalledOnce();
  });

  describe('check builtins being wrapped correctly', () => {
    test('math_max and math_min', async () => {
      await expectFinishedResult('math_max(1, 2, 3);').resolves.toEqual(3);
      await expectFinishedResult('math_min(1, 2, 3);').resolves.toEqual(1);
    });

    test('math_hypot takes any number of arguments', async () => {
      await expectFinishedResult('math_hypot(3, 4);').resolves.toEqual(5);
      await expectFinishedResult('math_hypot(2, 3, 6);').resolves.toEqual(7);
      await expectFinishedResult('math_hypot(5);').resolves.toEqual(5);
      await expectFinishedResult('math_hypot();').resolves.toEqual(0);
    });
  });
});
