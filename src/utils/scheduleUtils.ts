import { prisma } from '../config/prisma';
import { getLocalDayBounds, parseTimeToMinutes } from './dateUtils';

/**
 * Finds the first APPROVED event on a ground overlapping the requested date/time slot in Asia/Almaty (+05:00).
 */
export async function findOverlappingApprovedEvent(
  groundId: string,
  bookingDateStr: string,
  startTime: string,
  endTime: string,
  dbClient: any = prisma
) {
  const { startOfDay, endOfDay } = getLocalDayBounds(bookingDateStr);

  const approvedEvents = await dbClient.event.findMany({
    where: {
      ground_id: groundId,
      status: 'APPROVED',
      date: {
        gte: startOfDay,
        lte: endOfDay,
      },
    },
    select: {
      id: true,
      title: true,
      start_time: true,
      end_time: true,
      date: true,
    },
  });

  if (!approvedEvents || approvedEvents.length === 0) {
    return null;
  }

  const reqStartMin = parseTimeToMinutes(startTime);
  const rawReqEndMin = parseTimeToMinutes(endTime);
  const reqEndMin = rawReqEndMin <= reqStartMin ? 24 * 60 : rawReqEndMin;

  return (
    approvedEvents.find((ev: any) => {
      const evStartMin = parseTimeToMinutes(ev.start_time);
      const rawEvEndMin = parseTimeToMinutes(ev.end_time);
      const evEndMin = rawEvEndMin <= evStartMin ? 24 * 60 : rawEvEndMin;
      return reqStartMin < evEndMin && reqEndMin > evStartMin;
    }) || null
  );
}
