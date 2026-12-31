import { Chapter, type ChapterStrings } from '../langs';

/**
 * Run the mapping function over the items, filtering out any items that
 * that the mapping function returned `undefined` for
 */
export function mapAndFilter<T, U>(items: T[], mapper: (input: T) => U | undefined) {
  return items.reduce((res, item) => {
    const newItem = mapper(item);
    if (newItem !== undefined) return [...res, newItem];
    return res;
  }, [] as U[]);
}

/**
 * Type safe `Object.keys`
 */
export function objectKeys<T extends string | number | symbol>(obj: Record<T, any>): T[] {
  return Object.keys(obj) as T[];
}

/**
 * Given the chapter value, return the string name of that chapter
 */
export function getChapterName(chapter: Chapter) {
  return Chapter[chapter] as ChapterStrings;
}
