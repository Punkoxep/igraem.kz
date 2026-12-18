/**
 * @file matchers.ts
 * @description Technical keyword/regex matchers for interpreting canonical backend enums,
 * addresses, and user search queries without duplicating Cyrillic literals across modules.
 */

export const EXTRA_SPORT_KEYWORDS = {
  tennis: ['tennis', 'теннис', 'тенис'],
  workout: ['workout', 'воркаут'],
  dota2: ['dota', 'дота'],
  cs: ['counter strike', 'cs', 'кс'],
} as const;

export const TODAY_LABELS = new Set(['сегодня', 'бүгін', 'today']);
export const TOMORROW_LABELS = new Set(['завтра', 'ертең', 'tomorrow']);

export const GENERIC_ADDRESS_FRAGMENTS = [
  'произвольн',
  'своя локац',
  'точка на карте',
  'координаты:',
  'еркін',
  'картадағы нүкте',
  'координаттар:',
  'custom location',
  'point on map',
  'coordinates:',
] as const;

export const SCHOOL_DAY_VACATION_CODES = new Set(['NONE', 'VACATION', 'КАНИКУЛЫ']);
export const SCHOOL_DAY_SIX_DAY_CODES = new Set(['6-DAY', 'MON_SAT', '6-ДНЕВКА']);

export const SCHOOL_COURT_HINT_REGEX = /школ|лицей|гимназ|school|мектеп/i;

export const CITY_COORDS_BY_SLUG: Record<string, { lat: number; lng: number; zoom: number }> = {
  temirtau: { lat: 50.0549, lng: 72.9646, zoom: 13 },
  karaganda: { lat: 49.8047, lng: 73.1094, zoom: 12 },
  astana: { lat: 51.1694, lng: 71.4491, zoom: 12 },
  almaty: { lat: 43.2389, lng: 76.8897, zoom: 12 },
  shymkent: { lat: 42.3417, lng: 69.5901, zoom: 12 },
  aktobe: { lat: 50.2839, lng: 57.167, zoom: 12 },
  pavlodar: { lat: 52.2873, lng: 76.9674, zoom: 12 },
  'ust-kamenogorsk': { lat: 49.9483, lng: 82.6285, zoom: 12 },
  semey: { lat: 50.4111, lng: 80.2275, zoom: 12 },
  atyrau: { lat: 47.1164, lng: 51.883, zoom: 12 },
  kostanay: { lat: 53.2198, lng: 63.6354, zoom: 12 },
  kyzylorda: { lat: 44.8488, lng: 65.4823, zoom: 12 },
  uralsk: { lat: 51.2333, lng: 51.3667, zoom: 12 },
  petropavlovsk: { lat: 54.8753, lng: 69.1628, zoom: 12 },
  aktau: { lat: 43.6532, lng: 51.1575, zoom: 12 },
  taraz: { lat: 42.9, lng: 71.3667, zoom: 12 },
  kokshetau: { lat: 53.2833, lng: 69.3833, zoom: 12 },
  turkestan: { lat: 43.2973, lng: 68.2518, zoom: 12 },
  taldykorgan: { lat: 45.0156, lng: 78.3739, zoom: 12 },
  zhezkazgan: { lat: 47.7833, lng: 67.7667, zoom: 12 },
};

export const CITY_SLUG_ALIASES: Record<string, string> = {
  temirtau: 'temirtau',
  'темиртау': 'temirtau',
  'теміртау': 'temirtau',
  karaganda: 'karaganda',
  karagandy: 'karaganda',
  'караганда': 'karaganda',
  'караганды': 'karaganda',
  'қарағанды': 'karaganda',
  astana: 'astana',
  'астана': 'astana',
  almaty: 'almaty',
  'алматы': 'almaty',
  shymkent: 'shymkent',
  'шымкент': 'shymkent',
  aktobe: 'aktobe',
  'актобе': 'aktobe',
  'ақтөбе': 'aktobe',
  pavlodar: 'pavlodar',
  'павлодар': 'pavlodar',
  'ust-kamenogorsk': 'ust-kamenogorsk',
  oskemen: 'ust-kamenogorsk',
  'усть-каменогорск': 'ust-kamenogorsk',
  'өскемен': 'ust-kamenogorsk',
  semey: 'semey',
  'семей': 'semey',
  atyrau: 'atyrau',
  'атырау': 'atyrau',
  kostanay: 'kostanay',
  'костанай': 'kostanay',
  'қостанай': 'kostanay',
  kyzylorda: 'kyzylorda',
  'кызылорда': 'kyzylorda',
  'қызылорда': 'kyzylorda',
  uralsk: 'uralsk',
  oral: 'uralsk',
  'уральск': 'uralsk',
  'орал': 'uralsk',
  petropavlovsk: 'petropavlovsk',
  petropavl: 'petropavlovsk',
  'петропавловск': 'petropavlovsk',
  'петропавл': 'petropavlovsk',
  aktau: 'aktau',
  'актау': 'aktau',
  'ақтау': 'aktau',
  taraz: 'taraz',
  'тараз': 'taraz',
  kokshetau: 'kokshetau',
  'кокшетау': 'kokshetau',
  'көкшетау': 'kokshetau',
  turkestan: 'turkestan',
  'туркестан': 'turkestan',
  'түркістан': 'turkestan',
  taldykorgan: 'taldykorgan',
  'талдыкорган': 'taldykorgan',
  'талдықорған': 'taldykorgan',
  zhezkazgan: 'zhezkazgan',
  'жезказган': 'zhezkazgan',
  'жезқазған': 'zhezkazgan',
};

export const CITY_TRANSLATIONS: Record<
  string,
  { ru: string; kk: string; en: string }
> = {
  temirtau: { ru: 'Темиртау', kk: 'Теміртау', en: 'Temirtau' },
  karaganda: { ru: 'Караганда', kk: 'Қарағанды', en: 'Karaganda' },
  astana: { ru: 'Астана', kk: 'Астана', en: 'Astana' },
  almaty: { ru: 'Алматы', kk: 'Алматы', en: 'Almaty' },
  shymkent: { ru: 'Шымкент', kk: 'Шымкент', en: 'Shymkent' },
  aktobe: { ru: 'Актобе', kk: 'Ақтөбе', en: 'Aktobe' },
  pavlodar: { ru: 'Павлодар', kk: 'Павлодар', en: 'Pavlodar' },
  'ust-kamenogorsk': { ru: 'Усть-Каменогорск', kk: 'Өскемен', en: 'Ust-Kamenogorsk' },
  semey: { ru: 'Семей', kk: 'Семей', en: 'Semey' },
  atyrau: { ru: 'Атырау', kk: 'Атырау', en: 'Atyrau' },
  kostanay: { ru: 'Костанай', kk: 'Қостанай', en: 'Kostanay' },
  kyzylorda: { ru: 'Кызылорда', kk: 'Қызылорда', en: 'Kyzylorda' },
  uralsk: { ru: 'Уральск', kk: 'Орал', en: 'Oral' },
  petropavlovsk: { ru: 'Петропавловск', kk: 'Петропавл', en: 'Petropavlovsk' },
  aktau: { ru: 'Актау', kk: 'Ақтау', en: 'Aktau' },
  taraz: { ru: 'Тараз', kk: 'Тараз', en: 'Taraz' },
  kokshetau: { ru: 'Кокшетау', kk: 'Көкшетау', en: 'Kokshetau' },
  turkestan: { ru: 'Туркестан', kk: 'Түркістан', en: 'Turkestan' },
  taldykorgan: { ru: 'Талдыкорган', kk: 'Талдықорған', en: 'Taldykorgan' },
  zhezkazgan: { ru: 'Жезказган', kk: 'Жезқазған', en: 'Zhezkazgan' },
};

export const BOOKING_DEFAULT_AMENITIES = [
  'Lighting',
  'Artificial turf',
  'Smart lock TTLock',
] as const;

export const TEMIRTAU_STROITEL_NAME_REGEX = /строитель/i;
export const TEMIRTAU_MIRA_STREET_REGEX = /мира/i;
export const TEMIRTAU_METALLURGOV_STREET: Record<'ru' | 'kk' | 'en', string> = {
  ru: 'проспект Металлургов',
  kk: 'Металлургтер даңғылы',
  en: 'Metallurgov Ave',
};
export const HOUSE_PREFIX: Record<'ru' | 'kk' | 'en', string> = {
  ru: 'д.',
  kk: 'үй',
  en: 'No.',
};

export const ERROR_PATTERN_TRANSLATIONS: Array<{
  pattern: RegExp;
  kk: string;
  en: string;
}> = [
  {
    pattern: /неверн(ые|ый)?\s*(имя|логин|телефон|парол)/i,
    kk: 'Телефон нөмірі немесе құпиясөз қате',
    en: 'Invalid phone number or password',
  },
  {
    pattern: /пользователь не найден/i,
    kk: 'Пайдаланушы табылмады',
    en: 'User not found',
  },
  {
    pattern: /уже зарегистрирован/i,
    kk: 'Бұл телефон нөмірі немесе Email тіркелген',
    en: 'This phone number or email is already registered',
  },
  {
    pattern: /аккаунт.*заблокирован/i,
    kk: 'Сіздің аккаунтыңыз уақытша бұғатталды',
    en: 'Your account is temporarily suspended',
  },
  {
    pattern: /слот.*занят|время.*занято/i,
    kk: 'Таңдалған уақыт бос емес',
    en: 'Selected time slot is already booked',
  },
  {
    pattern: /слишком много запросов|превышен лимит/i,
    kk: 'Сұраныстар тым көп. Сәл кейінірек қайталап көріңіз',
    en: 'Too many requests. Please try again later',
  },
  {
    pattern: /доступ запрещен|нет прав|требуются права/i,
    kk: 'Қолжетімділік шектелген',
    en: 'Access denied',
  },
  {
    pattern: /не удалось открыть замок/i,
    kk: 'Құлыпты ашу мүмкін болмады',
    en: 'Failed to unlock the gate',
  },
  {
    pattern: /срок действия.*истек|токен недействителен/i,
    kk: 'Сілтеменің мерзімі аяқталды немесе жарамсыз',
    en: 'Link expired or invalid token',
  },
  {
    pattern: /ошибка сети|failed to fetch/i,
    kk: 'Желі қатесі. Қосылымды тексеріңіз',
    en: 'Network error. Please check your connection',
  },
  {
    pattern: /отметка явки.*уже отправлена/i,
    kk: 'Бұл жиын бойынша қатысу белгісі жіберілген',
    en: 'Attendance for this game has already been submitted',
  },
  {
    pattern: /недостаточн.*рейтинг|низкий рейтинг/i,
    kk: 'Бұл жиынға қосылу үшін сенімділік рейтингі жеткіліксіз',
    en: 'Your reliability rating is too low for this game',
  },
  {
    pattern: /создание и участие в сборах.*ограничен|пауз.*сыграем/i,
    kk: '«Ойнайық» жиындарын құру және қатысу уақытша шектелген',
    en: 'Creating and joining pickup games is temporarily restricted',
  },
  {
    pattern: /оспаривание.*уже отправлен/i,
    kk: 'Даулау бұрын жіберілген',
    en: 'A dispute has already been submitted',
  },
  {
    pattern: /окно.*оспаривания.*закрыт|срок оспаривания истёк/i,
    kk: 'Даулау мерзімі аяқталды',
    en: 'The dispute window has closed',
  },
  {
    pattern: /неявка.*бронь|неявка на игру|неявка организатора/i,
    kk: 'Ойынға немесе броньға келмеу',
    en: 'No-show penalty',
  },
  {
    pattern: /недопустимые слова/i,
    kk: 'Мәтінде рұқсат етілмеген сөздер бар',
    en: 'Text contains inappropriate words',
  },
  {
    pattern: /не более 1 народной точки в час/i,
    kk: 'Сағатына ең көбі 1 халықтық нүкте қосуға болады',
    en: 'At most 1 community spot can be added per hour',
  },
  {
    pattern: /суточный лимит.*3 народных точек/i,
    kk: 'Тәуліктік лимит таусылды: 24 сағатта 3 нүкте',
    en: 'Daily limit reached: 3 community spots per 24 hours',
  },
  {
    pattern: /активные сборы других игроков/i,
    kk: 'Басқа ойыншылардың белсенді жиындары бар кезде жою мүмкін емес',
    en: 'Cannot delete while other players have active games here',
  },
  {
    pattern: /уже отправляли жалобу/i,
    kk: 'Сіз бұл алаңға шағым жіберіп қойғансыз',
    en: 'You have already reported this spot',
  },
];

export const TRANSIENT_ERROR_PATTERNS = {
  NETWORK_OFFLINE:
    /failed to fetch|load failed|networkerror|network request failed|err_internet_disconnected|ошибка сети|нет подключения к интернету|желі қатесі/i,
  REQUEST_TIMEOUT:
    /aborterror|the operation was aborted|timed out|timeout|превышено время ожидания/i,
  SERVICE_UNAVAILABLE:
    /\((50[234]|52\d|530)\)|\b(502|503|504|52\d|530)\b|cloudflare|origin dns|bad gateway|gateway time-?out|service unavailable|<!doctype|<html\b/i,
  SERVER_ERROR: /ошибка сервера\s*\(500\)|сервер қатесі\s*\(500\)|server error\s*\(500\)/i,
} as const;
