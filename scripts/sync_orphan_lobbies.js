const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function checkLobbies() {
  const lobbies = await prisma.pickupLobby.findMany({
    include: { booking: true }
  });
  console.log('Total lobbies:', lobbies.length);
  for (const l of lobbies) {
    console.log({
      id: l.id,
      title: l.title,
      creatorId: l.creatorId,
      status: l.status,
      bookingId: l.bookingId,
      bookingStatus: l.booking ? l.booking.status : 'NO_BOOKING'
    });
  }

  // Find lobbies where booking is cancelled or missing (if bookingId was set)
  const orphanCancelled = await prisma.pickupLobby.updateMany({
    where: {
      status: { in: ['OPEN', 'FULL', 'IN_PROGRESS'] },
      OR: [
        {
          booking: {
            status: { in: ['cancelled', 'CANCELLED'] }
          }
        }
      ]
    },
    data: {
      status: 'CANCELLED'
    }
  });

  console.log('Updated orphan/cancelled lobbies to CANCELLED:', orphanCancelled.count);

  // Expired lobbies (endTime <= now)
  const expired = await prisma.pickupLobby.updateMany({
    where: {
      status: { in: ['OPEN', 'FULL'] },
      endTime: { lte: new Date() }
    },
    data: {
      status: 'COMPLETED'
    }
  });

  console.log('Updated past lobbies to COMPLETED:', expired.count);
}

checkLobbies().catch(console.error).finally(() => prisma.$disconnect());
