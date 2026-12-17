import { Request, Response } from 'express';
import { prisma } from '../config/prisma';

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const TOP_CITY_PRIORITY: Record<string, number> = {
  karaganda: 1,
  astana: 2,
  almaty: 3,
  shymkent: 4,
};

export class CitiesController {
  /**
   * Публичный список городов (`GET /api/cities` / `GET /api/v1/cities`).
   * Возвращает все активные города (`is_active: true`) со счётчиками `activeGroundsCount` и `grounds_count`.
   * Порядок: города с активными официальными площадками -> топ-города -> остальные по алфавиту.
   */
  public static async getPublicCities(req: Request, res: Response) {
    try {
      const cities = await prisma.city.findMany({
        where: {
          is_active: true,
        },
        include: {
          _count: {
            select: {
              grounds: {
                where: { status: 'ACTIVE' },
              },
            },
          },
        },
      });

      const data = cities
        .map((c) => ({
          id: c.id,
          slug: c.slug,
          name: c.name,
          center_lat: c.center_lat,
          center_lng: c.center_lng,
          default_zoom: c.default_zoom,
          timezone: c.timezone,
          is_active: c.is_active,
          activeGroundsCount: c._count.grounds,
          grounds_count: c._count.grounds,
        }))
        .sort((a, b) => {
          const aHasGrounds = a.activeGroundsCount > 0 ? 1 : 0;
          const bHasGrounds = b.activeGroundsCount > 0 ? 1 : 0;
          if (aHasGrounds !== bHasGrounds) return bHasGrounds - aHasGrounds;
          if (a.activeGroundsCount !== b.activeGroundsCount) {
            return b.activeGroundsCount - a.activeGroundsCount;
          }

          const aPrio = TOP_CITY_PRIORITY[a.slug] ?? Number.MAX_SAFE_INTEGER;
          const bPrio = TOP_CITY_PRIORITY[b.slug] ?? Number.MAX_SAFE_INTEGER;
          if (aPrio !== bPrio) return aPrio - bPrio;

          return a.name.localeCompare(b.name, 'ru');
        });

      return res.json({
        success: true,
        data,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error?.message || 'Ошибка загрузки городов' });
    }
  }

  /**
   * Полный справочник городов для `/admin` со счётчиками по статусам площадок.
   * @route GET /api/admin/cities
   */
  public static async getAdminCities(req: Request, res: Response) {
    try {
      const [cities, grouped] = await Promise.all([
        prisma.city.findMany({
          orderBy: [{ name: 'asc' }],
        }),
        prisma.ground.groupBy({
          by: ['city_id', 'status'],
          where: { city_id: { not: null } },
          _count: { _all: true },
        }),
      ]);

      const countsByCity = new Map<string, { activeCount: number; stagingCount: number; maintenanceCount: number }>();
      for (const row of grouped) {
        if (!row.city_id) continue;
        const entry = countsByCity.get(row.city_id) || { activeCount: 0, stagingCount: 0, maintenanceCount: 0 };
        const st = String(row.status || 'ACTIVE').toUpperCase();
        if (st === 'ACTIVE') entry.activeCount += row._count._all;
        else if (st === 'STAGING') entry.stagingCount += row._count._all;
        else if (st === 'MAINTENANCE') entry.maintenanceCount += row._count._all;
        countsByCity.set(row.city_id, entry);
      }

      const data = cities.map((c) => {
        const counts = countsByCity.get(c.id) || { activeCount: 0, stagingCount: 0, maintenanceCount: 0 };
        return {
          ...c,
          ...counts,
          totalCount: counts.activeCount + counts.stagingCount + counts.maintenanceCount,
        };
      });

      return res.json({
        success: true,
        data,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error?.message || 'Ошибка загрузки справочника городов' });
    }
  }

  /**
   * Создание нового города (Admin).
   * @route POST /api/admin/cities
   */
  public static async createAdminCity(req: Request, res: Response) {
    try {
      const { name, slug, center_lat, center_lng, default_zoom, timezone, is_active } = req.body;

      const cleanName = typeof name === 'string' ? name.trim() : '';
      const cleanSlug = typeof slug === 'string' ? normalizeSlug(slug) : '';
      const lat = Number(center_lat);
      const lng = Number(center_lng);
      const zoom = default_zoom !== undefined ? parseInt(String(default_zoom), 10) : 13;

      if (!cleanName || !cleanSlug || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        return res.status(400).json({
          success: false,
          message: 'Укажите корректные name, slug (латиницей), center_lat и center_lng',
        });
      }

      const existing = await prisma.city.findUnique({ where: { slug: cleanSlug } });
      if (existing) {
        return res.status(409).json({
          success: false,
          message: `Город со slug "${cleanSlug}" уже существует`,
        });
      }

      const created = await prisma.city.create({
        data: {
          name: cleanName,
          slug: cleanSlug,
          center_lat: lat,
          center_lng: lng,
          default_zoom: Number.isFinite(zoom) && zoom >= 3 && zoom <= 19 ? zoom : 13,
          timezone: typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'Asia/Almaty',
          is_active: is_active !== undefined ? Boolean(is_active) : true,
        },
      });

      return res.status(201).json({
        success: true,
        message: `Город «${created.name}» создан`,
        data: created,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error?.message || 'Ошибка создания города' });
    }
  }

  /**
   * Обновление параметров города (Admin).
   * @route PUT /api/admin/cities/:id
   */
  public static async updateAdminCity(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const existing = await prisma.city.findUnique({ where: { id } });
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Город не найден' });
      }

      const { name, slug, center_lat, center_lng, default_zoom, timezone, is_active } = req.body;
      const cleanName = typeof name === 'string' && name.trim() ? name.trim() : existing.name;
      const cleanSlug = typeof slug === 'string' && slug.trim() ? normalizeSlug(slug) : existing.slug;

      if (cleanSlug !== existing.slug) {
        const dup = await prisma.city.findUnique({ where: { slug: cleanSlug } });
        if (dup && dup.id !== id) {
          return res.status(409).json({ success: false, message: `Город со slug "${cleanSlug}" уже существует` });
        }
      }

      const lat = center_lat !== undefined ? Number(center_lat) : existing.center_lat;
      const lng = center_lng !== undefined ? Number(center_lng) : existing.center_lng;
      const zoom = default_zoom !== undefined ? parseInt(String(default_zoom), 10) : existing.default_zoom;

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return res.status(400).json({ success: false, message: 'Некорректные координаты центра города' });
      }

      const updated = await prisma.city.update({
        where: { id },
        data: {
          name: cleanName,
          slug: cleanSlug,
          center_lat: lat,
          center_lng: lng,
          default_zoom: Number.isFinite(zoom) && zoom >= 3 && zoom <= 19 ? zoom : existing.default_zoom,
          timezone: typeof timezone === 'string' && timezone.trim() ? timezone.trim() : existing.timezone,
          is_active: is_active !== undefined ? Boolean(is_active) : existing.is_active,
        },
      });

      if (cleanName !== existing.name) {
        await prisma.ground.updateMany({
          where: { city_id: id },
          data: { city: cleanName },
        });
      }

      return res.json({
        success: true,
        message: `Город «${updated.name}» обновлен`,
        data: updated,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error?.message || 'Ошибка обновления города' });
    }
  }
}
