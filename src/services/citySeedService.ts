import { prisma } from '../config/prisma';

export interface DefaultCitySeed {
  slug: string;
  name: string;
  center_lat: number;
  center_lng: number;
  default_zoom: number;
  timezone: string;
  is_active: boolean;
}

export const DEFAULT_CITIES: DefaultCitySeed[] = [
  {
    slug: 'temirtau',
    name: 'Темиртау',
    center_lat: 50.0549,
    center_lng: 72.9646,
    default_zoom: 13,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'karaganda',
    name: 'Караганда',
    center_lat: 49.8047,
    center_lng: 73.1094,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'astana',
    name: 'Астана',
    center_lat: 51.1694,
    center_lng: 71.4491,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'almaty',
    name: 'Алматы',
    center_lat: 43.2389,
    center_lng: 76.8897,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'shymkent',
    name: 'Шымкент',
    center_lat: 42.3417,
    center_lng: 69.5901,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'aktobe',
    name: 'Актобе',
    center_lat: 50.2839,
    center_lng: 57.167,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'pavlodar',
    name: 'Павлодар',
    center_lat: 52.2873,
    center_lng: 76.9674,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'ust-kamenogorsk',
    name: 'Усть-Каменогорск',
    center_lat: 49.9483,
    center_lng: 82.6285,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'semey',
    name: 'Семей',
    center_lat: 50.4111,
    center_lng: 80.2275,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'atyrau',
    name: 'Атырау',
    center_lat: 47.1164,
    center_lng: 51.883,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'kostanay',
    name: 'Костанай',
    center_lat: 53.2198,
    center_lng: 63.6354,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'kyzylorda',
    name: 'Кызылорда',
    center_lat: 44.8488,
    center_lng: 65.4823,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'uralsk',
    name: 'Уральск',
    center_lat: 51.2333,
    center_lng: 51.3667,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'petropavlovsk',
    name: 'Петропавловск',
    center_lat: 54.8753,
    center_lng: 69.1628,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'aktau',
    name: 'Актау',
    center_lat: 43.6532,
    center_lng: 51.1575,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'taraz',
    name: 'Тараз',
    center_lat: 42.9,
    center_lng: 71.3667,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'kokshetau',
    name: 'Кокшетау',
    center_lat: 53.2833,
    center_lng: 69.3833,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'turkestan',
    name: 'Туркестан',
    center_lat: 43.2973,
    center_lng: 68.2518,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'taldykorgan',
    name: 'Талдыкорган',
    center_lat: 45.0156,
    center_lng: 78.3739,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
  {
    slug: 'zhezkazgan',
    name: 'Жезказган',
    center_lat: 47.7833,
    center_lng: 67.7667,
    default_zoom: 12,
    timezone: 'Asia/Almaty',
    is_active: true,
  },
];

/**
 * Идемпотентная инициализация справочника городов (`cities`) и привязка существующих площадок Темиртау
 * без перезаписи существующих данных и без создания тестовых площадок.
 */
export async function ensureDefaultCitiesAndGroundLinks(): Promise<void> {
  const citiesBySlug = new Map<string, { id: string; name: string; slug: string }>();

  for (const c of DEFAULT_CITIES) {
    const saved = await prisma.city.upsert({
      where: { slug: c.slug },
      update: {},
      create: c,
      select: { id: true, name: true, slug: true },
    });
    citiesBySlug.set(c.slug, saved);
  }

  const temirtau = citiesBySlug.get('temirtau');
  if (temirtau) {
    await prisma.ground.updateMany({
      where: {
        city_id: null,
        OR: [
          { city: { contains: 'Темиртау', mode: 'insensitive' } },
          { city: { contains: 'Temirtau', mode: 'insensitive' } },
          { address: { contains: 'Темиртау', mode: 'insensitive' } },
          { address: { contains: 'Temirtau', mode: 'insensitive' } },
          { name: { contains: 'Школа №11', mode: 'insensitive' } },
        ],
      },
      data: {
        city_id: temirtau.id,
        city: temirtau.name,
      },
    });
  }
}
