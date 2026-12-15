import { Language, LANGUAGE_NAMES, SUPPORTED_LANGUAGES } from './types';
import { baseRu, baseKk, baseEn } from './locales/base';
import { bookingRu, bookingKk, bookingEn } from './locales/booking';
import { playRu, playKk, playEn } from './locales/play';
import { profileRu, profileKk, profileEn } from './locales/profile';
import { tournamentsRu, tournamentsKk, tournamentsEn } from './locales/tournaments';
import { eventsRu, eventsKk, eventsEn } from './locales/events';

export type { Language };
export { LANGUAGE_NAMES, SUPPORTED_LANGUAGES };

const ru = {
  ...baseRu,
  ...bookingRu,
  ...playRu,
  ...profileRu,
  ...tournamentsRu,
  ...eventsRu,
};

export type TranslationDict = typeof ru;

const kk: TranslationDict = {
  ...baseKk,
  ...bookingKk,
  ...playKk,
  ...profileKk,
  ...tournamentsKk,
  ...eventsKk,
};

const en: TranslationDict = {
  ...baseEn,
  ...bookingEn,
  ...playEn,
  ...profileEn,
  ...tournamentsEn,
  ...eventsEn,
};

export const translations: Record<Language, TranslationDict> = {
  ru,
  kk,
  en,
};
