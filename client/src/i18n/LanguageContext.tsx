import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { Language, TranslationDict, translations } from './translations';
import { getActiveLanguage } from './helpers';

interface LanguageContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  t: TranslationDict;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'ru',
  setLang: () => {},
  t: translations.ru,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => getActiveLanguage());

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const setLang = useCallback((nextLang: Language) => {
    setLangState(nextLang);
    if (typeof window !== 'undefined') {
      localStorage.setItem('language', nextLang);
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = nextLang;
    }
  }, []);

  return (
    <LanguageContext.Provider value={{ lang, setLang, t: translations[lang] || translations.ru }}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(overrideLang?: Language): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (overrideLang && overrideLang !== ctx.lang) {
    return {
      lang: overrideLang,
      setLang: ctx.setLang,
      t: translations[overrideLang] || translations.ru,
    };
  }
  return ctx;
}
