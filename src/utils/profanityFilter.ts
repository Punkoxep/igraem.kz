export class ProfanityError extends Error {
  public readonly statusCode = 400;
  public readonly code = 'PROFANITY_DETECTED';
  public readonly field: string;

  constructor(field: string, message = 'Текст содержит недопустимые слова') {
    super(message);
    this.name = 'ProfanityError';
    this.field = field;
  }
}

const WHITELIST_EXACT = new Set([
  'бля', // only whitelisted never; kept empty intentionally
]);
WHITELIST_EXACT.clear();

/**
 * Whitelisted safe word stems / words across RU, KK, EN so sports terms,
 * addresses and everyday words are never flagged as false positives.
 */
const SAFE_WORD_STEMS = [
  'команд',
  'ребен',
  'ребят',
  'страхов',
  'подстрах',
  'застрах',
  'перестрах',
  'бассейн',
  'класс',
  'пасс',
  'масс',
  'ассист',
  'ассамбл',
  'хлеб',
  'сабл',
  'грабл',
  'стебел',
  'стебл',
  'рубл',
  'корабл',
  'ансамбл',
  'мандарин',
  'употребл',
  'потребл',
  'требов',
  'оскорбл',
  'скипидар',
  'дубляж',
  'дубл',
  'ослабл',
  'углубл',
  'влюбл',
  'расслабл',
  'истребл',
  'колебл',
  'анализ',
  'канал',
  'пенал',
  'финал',
  'арсенал',
  'трасса',
  'касса',
  'массаж',
  'пассаж',
  'компас',
  'атаман',
  'шаман',
  'роман',
  'диван',
  'карма',
  'аман',
  'самат',
  'жаман',
  'тамаша',
  'арман',
  'алмат',
  'астан',
  'темиртау',
  'караганд',
  'небес',
  'хребет',
  'учеб',
  'свадеб',
  'судеб',
  'волшеб',
  'пособи',
  'особ',
  'способ',
  'погиб',
  'небо',
  'недел',
  'забор',
  'забот',
  'забыл',
  'забра',
  'мебел',
  'кабел',
  'прибыл',
  'прибил',
  'пробел',
  'юбиле',
  'любой',
  'любит',
  'любл',
  'блюд',
  'наблюд',
  'верблюд',
  'салют',
  'абсолют',
  'приют',
  'себе',
  'себя',
  'тебе',
  'тебя',
  'лебед',
  'гребл',
  'гребн',
  'хребт',
  'щебен',
  'pass',
  'class',
  'grass',
  'glass',
  'mass',
  'assist',
  'classic',
  'assassin',
  'cocktail',
  'peacock',
  'shuttlecock',
  'arsenal',
  'canal',
  'basement',
  'scrap',
  'hello',
  'shell',
  'skill',
  'drill',
  'match',
  'title',
  'compass',
  'embassy',
  'harass',
  'amateur',
  'pickup',
  'basketball',
  'football',
  'volleyball',
  'streetball',
];

const CYRILLIC_LOOKALIKES: Record<string, string> = {
  '0': 'о',
  '3': 'з',
  '4': 'ч',
  '6': 'б',
  '1': 'и',
  '@': 'а',
  '$': 'с',
  a: 'а',
  b: 'в',
  c: 'с',
  e: 'е',
  h: 'н',
  k: 'к',
  m: 'м',
  o: 'о',
  p: 'р',
  t: 'т',
  x: 'х',
  y: 'у',
  u: 'у',
  i: 'и',
  l: 'л',
  n: 'п',
  r: 'р',
  'қ': 'к',
  'ғ': 'г',
  'ү': 'у',
  'ұ': 'у',
  'ө': 'о',
  'ә': 'а',
  'і': 'и',
  'ң': 'н',
  'һ': 'х',
};

const LATIN_DIGIT_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '@': 'a',
  '$': 's',
};

const CYRILLIC_EXACT_PROFANE = new Set([
  'бля',
  'бль',
  'мля',
  'хер',
  'лох',
  'чмо',
  'жоп',
  'сик',
  'кот',
]);
// Wait: never match innocent words like "кот" (cat)! Keep CYRILLIC_EXACT_PROFANE strictly profane:
CYRILLIC_EXACT_PROFANE.delete('кот');
CYRILLIC_EXACT_PROFANE.delete('лох');

const CYRILLIC_PROFANE_STEMS = [
  'хуй',
  'хуя',
  'хуе',
  'хуи',
  'хую',
  'наху',
  'поху',
  'охуе',
  'ахуе',
  'пизд',
  'бляд',
  'блят',
  'бляс',
  'бляц',
  'блях',
  'ебат',
  'ебан',
  'ебл',
  'ебуч',
  'ебут',
  'ебыр',
  'ебну',
  'заеб',
  'наеб',
  'поеб',
  'проеб',
  'уеб',
  'выеб',
  'отъеб',
  'отеб',
  'съеб',
  'себ',
  'долбоеб',
  'мудак',
  'мудил',
  'пидор',
  'пидар',
  'гандон',
  'гондон',
  'шлюх',
  'залуп',
  'сука',
  'сучк',
  'ублюд',
  'котак',
  'котакбас',
  'сигей',
  'сигил',
  'сиктир',
  'шешенди',
  'шешеннин',
  'шешес',
  'амын',
  'амынд',
  'амдык',
];

// Notice 'себ' could false-trigger on 'себе'/'себя'/'себестоимость', already in SAFE_WORD_STEMS,
// OR require explicit hard-sign / context -> remove overly broad 'себ' and use 'сьеб'/'съеб'/'съебк':
const FILTERED_CYRILLIC_STEMS = CYRILLIC_PROFANE_STEMS.filter((s) => s !== 'себ').concat([
  'сьеб',
  'съеб',
  'уебищ',
  'разьеб',
  'разъеб',
  'подьеб',
  'подъеб',
  'залуп',
]);

const LATIN_EXACT_PROFANE = new Set([
  'dick',
  'cock',
  'prick',
  'twat',
  'piss',
  'ass',
  'xuy',
  'xui',
  'huy',
  'hui',
  'blya',
]);

const LATIN_PROFANE_STEMS = [
  'fuck',
  'fuk',
  'shit',
  'bitch',
  'cunt',
  'whore',
  'slut',
  'dickhead',
  'motherfuck',
  'asshole',
  'bastard',
  'bullshit',
  'faggot',
  'nigger',
  'nigga',
  'cocksuck',
  'pussy',
  'wanker',
  'blowjob',
  'khuy',
  'nahuy',
  'nahui',
  'naxuy',
  'pohuy',
  'poxuy',
  'oxue',
  'ohue',
  'blyat',
  'blyad',
  'pizd',
  'ebat',
  'eban',
  'yebat',
  'zaeb',
  'naeb',
  'suka',
  'cyka',
  'pidor',
  'pidar',
  'gandon',
  'mudak',
  'shlyuh',
  'shluh',
  'zalup',
  'qotaq',
  'kotak',
  'qotaqbas',
  'kotakbas',
  'sigein',
  'sigeiin',
  'sigeiyn',
  'sgein',
  'sheshendi',
  'sheshennin',
  'amyn',
  'amdyk',
];

function collapseRepeats(input: string): string {
  return input.replace(/(.)\1+/g, '$1');
}

function stripSeparators(token: string): string {
  return token.replace(/[^a-zа-яёәғқңөұүһі0-9@$]/gi, '');
}

function isSafeToken(rawLowerWord: string): boolean {
  const plain = rawLowerWord.replace(/[^a-zа-яёәғқңөұүһі]/gi, '');
  if (!plain) return true;
  if (SAFE_WORD_STEMS.some((stem) => plain.startsWith(stem))) {
    return true;
  }
  return false;
}

function normalizeCyrillicCandidate(candidate: string): { raw: string; collapsed: string } {
  let mapped = '';
  for (const ch of candidate) {
    mapped += CYRILLIC_LOOKALIKES[ch] || ch;
  }
  const cyrOnly = mapped.replace(/[^а-я]/g, '');
  return {
    raw: cyrOnly,
    collapsed: collapseRepeats(cyrOnly),
  };
}

function normalizeLatinCandidate(candidate: string): { raw: string; collapsed: string } {
  let mapped = '';
  for (const ch of candidate) {
    mapped += LATIN_DIGIT_MAP[ch] || ch;
  }
  const latOnly = mapped.replace(/[^a-z]/g, '');
  return {
    raw: latOnly,
    collapsed: collapseRepeats(latOnly),
  };
}

function matchesProfanityCandidate(candidate: string): boolean {
  if (!candidate || candidate.length < 3) return false;
  if (isSafeToken(candidate)) return false;

  const cyr = normalizeCyrillicCandidate(candidate);
  for (const form of [cyr.raw, cyr.collapsed]) {
    if (!form) continue;
    if (CYRILLIC_EXACT_PROFANE.has(form)) return true;
    if (FILTERED_CYRILLIC_STEMS.some((stem) => form.includes(stem))) {
      return true;
    }
  }

  const lat = normalizeLatinCandidate(candidate);
  for (const form of [lat.raw, lat.collapsed]) {
    if (!form) continue;
    if (LATIN_EXACT_PROFANE.has(form)) return true;
    if (LATIN_PROFANE_STEMS.some((stem) => form.includes(stem))) {
      return true;
    }
  }

  return false;
}

export function containsProfanity(text?: string | null): boolean {
  if (!text || typeof text !== 'string') return false;
  const lowered = text.toLowerCase().replace(/ё/g, 'е').trim();
  if (!lowered) return false;

  const rawTokens = lowered.split(/\s+/).filter(Boolean);
  const cleanedTokens = rawTokens.map((tok) => stripSeparators(tok));

  // 1. Check each individual token (catches "б.л.я", "х-у-й", "бллляяя", "s0ka", etc.)
  for (let i = 0; i < cleanedTokens.length; i++) {
    const cleaned = cleanedTokens[i];
    if (!cleaned) continue;
    if (matchesProfanityCandidate(cleaned)) {
      return true;
    }

    // Also handle punctuation-separated chunks inside one token like "нормально/хуй"
    const subParts = rawTokens[i].split(/[^a-zа-яёәғқңөұүһі0-9@$]+/i).filter(Boolean);
    for (const part of subParts) {
      if (matchesProfanityCandidate(part)) {
        return true;
      }
    }
  }

  // 2. Check glued short tokens (window 2..7) to catch spaced evasion like "х у й", "б л я", "f u c k"
  for (let i = 0; i < cleanedTokens.length; i++) {
    if (!cleanedTokens[i] || cleanedTokens[i].length > 2) continue;
    let glued = cleanedTokens[i];
    for (let len = 2; len <= 7 && i + len - 1 < cleanedTokens.length; len++) {
      const nextTok = cleanedTokens[i + len - 1];
      if (!nextTok || nextTok.length > 2) break;
      glued += nextTok;
      if (matchesProfanityCandidate(glued)) {
        return true;
      }
    }
  }

  return false;
}

export function assertNoProfanity(fields: Record<string, string | null | undefined>): void {
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value === 'string' && value.trim() && containsProfanity(value)) {
      throw new ProfanityError(field);
    }
  }
}
