export type Language = 'ru' | 'kk' | 'en';

export const LANGUAGE_NAMES: Record<Language, string> = {
  ru: 'Русский',
  kk: 'Қазақша',
  en: 'English',
};

export const SUPPORTED_LANGUAGES: Language[] = ['ru', 'kk', 'en'];
