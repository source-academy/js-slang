import { describe, expect, test } from 'vitest';
import { Chapter } from '../../langs';
import { getChapterName } from '../misc';

describe(getChapterName, () =>
  test.each([
    ['SOURCE_1', Chapter.SOURCE_1],
    ['SOURCE_2', Chapter.SOURCE_2],
    ['SOURCE_3', Chapter.SOURCE_3],
    ['SOURCE_4', Chapter.SOURCE_4],
    ['FULL_JS', Chapter.FULL_JS],
  ])('%s', (expected, input) => expect(getChapterName(input)).toEqual(expected)),
);
