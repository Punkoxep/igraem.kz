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
