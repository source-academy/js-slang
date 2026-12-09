export enum Chapter {
  SOURCE_1 = 1,
  SOURCE_2 = 2,
  SOURCE_3 = 3,
  SOURCE_4 = 4,
  FULL_JS = -1,
  HTML = -2,
  FULL_C = -14,
  FULL_JAVA = -15,
  LIBRARY_PARSER = 100,
}

export type ChapterStrings = keyof typeof Chapter;

export type LanguageOptions = Record<string, string>;
