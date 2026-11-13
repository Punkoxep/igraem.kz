const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const deletedHtml = await prisma.pickupLobby.deleteMany({
    where: {
      OR: [
        { title: { contains: '<' } },
        { title: { contains: '>' } }
      ]
    }
  });
  console.log('Deleted HTML test lobbies:', deletedHtml.count);

  const lobbies = await prisma.pickupLobby.findMany();
  console.log('Remaining Lobbies in DB:', lobbies.map(l => ({ id: l.id, title: l.title, status: l.status })));
}

main().catch(console.error).finally(() => prisma.$disconnect());
