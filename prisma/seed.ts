import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting Database Seeding...');

  const isProd = process.env.NODE_ENV === 'production';
  const rawSeedPassword = process.env.SEED_ADMIN_PASSWORD?.trim();
  if (isProd && !rawSeedPassword) {
    throw new Error('[Seed] SEED_ADMIN_PASSWORD must be provided in production');
  }

  const effectivePassword = rawSeedPassword || crypto.randomBytes(12).toString('hex');
  const password_hash = await bcrypt.hash(effectivePassword, 10);
  const fixedCreatedAt = new Date('2026-01-01T00:00:00.000Z');

  const targetUsers = [
    {
      iin: process.env.SEED_ADMIN_IIN || '900101300018',
      phone_number: process.env.SEED_ADMIN_PHONE || '+77000000001',
      full_name: process.env.SEED_ADMIN_NAME || 'Dev Admin',
      role: 'admin',
      birth_date: new Date('1990-01-01'),
      gender: 'male',
    },
    {
      iin: '910202300024',
      phone_number: '+77000000002',
      full_name: 'Dev Player 1',
      role: 'client',
      birth_date: new Date('1991-02-02'),
      gender: 'male',
    },
    {
      iin: '920303300031',
      phone_number: '+77000000003',
      full_name: 'Dev Player 2',
      role: 'client',
      birth_date: new Date('1992-03-03'),
      gender: 'male',
    },
  ];

  // Upsert initial dev/admin users without touching or deleting any other users
  for (const userDef of targetUsers) {
    await prisma.user.upsert({
      where: { iin: userDef.iin },
      update: {
        phone_number: userDef.phone_number,
        full_name: userDef.full_name,
        role: userDef.role,
        created_at: fixedCreatedAt,
        is_banned: false,
        banned_until: null,
        is_blocked: false,
      },
      create: {
        iin: userDef.iin,
        phone_number: userDef.phone_number,
        full_name: userDef.full_name,
        birth_date: userDef.birth_date,
        gender: userDef.gender,
        role: userDef.role,
        password_hash,
        created_at: fixedCreatedAt,
      },
    });
  }

  const targetLockId = process.env.TTLOCK_LOCK_ID || 'DEV_LOCK_ID';
  const targetMacAddress = process.env.TTLOCK_MAC_ADDRESS || '00:00:00:00:00:00';

  // Sports Grounds for School #11
  const footballGround = await prisma.ground.upsert({
    where: { qr_code_token: 'QR_SCHOOL11_FOOTBALL' },
    update: {
      latitude: 50.060371,
      longitude: 72.993374,
      rating: 0.0,
      is_school_court: true,
      school_days: 'VACATION',
      school_hours_start: '08:00',
      school_hours_end: '15:00',
      ttlock_lock_id: targetLockId,
      ttlock_mac_address: targetMacAddress,
    },
    create: {
      name: 'Спортивная площадка Школа №11 (Футбольное поле)',
      type: 'football',
      address: 'Школа №11',
      latitude: 50.060371,
      longitude: 72.993374,
      operating_schedule: '08:00 - 23:00',
      cost_per_hour: 10000,
      rating: 0.0,
      is_school_court: true,
      school_days: 'VACATION',
      school_hours_start: '08:00',
      school_hours_end: '15:00',
      qr_code_token: 'QR_SCHOOL11_FOOTBALL',
      ttlock_lock_id: targetLockId,
      ttlock_mac_address: targetMacAddress,
    },
  });

  const basketballGround = await prisma.ground.upsert({
    where: { qr_code_token: 'QR_SCHOOL11_BASKETBALL' },
    update: {
      latitude: 50.060371,
      longitude: 72.993374,
      rating: 0.0,
      is_school_court: true,
      school_days: 'VACATION',
      school_hours_start: '08:00',
      school_hours_end: '15:00',
      ttlock_lock_id: targetLockId,
      ttlock_mac_address: targetMacAddress,
    },
    create: {
      name: 'Спортивная площадка Школа №11 (Баскетбольная площадка)',
      type: 'basketball',
      address: 'Школа №11',
      latitude: 50.060371,
      longitude: 72.993374,
      operating_schedule: '08:00 - 23:00',
      cost_per_hour: 8000,
      rating: 0.0,
      is_school_court: true,
      school_days: 'VACATION',
      school_hours_start: '08:00',
      school_hours_end: '15:00',
      qr_code_token: 'QR_SCHOOL11_BASKETBALL',
      ttlock_lock_id: targetLockId,
      ttlock_mac_address: targetMacAddress,
    },
  });

  // Direct Wi-Fi Lock Connections (Permanent Direct Cloud Connection)
  await prisma.gateway.upsert({
    where: { ttlock_gateway_id: 'GW_SCHOOL11_FOOTBALL_01' },
    update: { ground_id: footballGround.id, gateway_name: 'TTLock Direct Wi-Fi (Школа №11 - Футбол)', status: 'online', last_ping_at: new Date() },
    create: {
      ground_id: footballGround.id,
      gateway_name: 'TTLock Direct Wi-Fi (Школа №11 - Футбол)',
      ttlock_gateway_id: 'GW_SCHOOL11_FOOTBALL_01',
      status: 'online',
    },
  });

  await prisma.gateway.upsert({
    where: { ttlock_gateway_id: 'GW_SCHOOL11_BASKETBALL_02' },
    update: { ground_id: basketballGround.id, gateway_name: 'TTLock Direct Wi-Fi (Школа №11 - Баскетбол)', status: 'online', last_ping_at: new Date() },
    create: {
      ground_id: basketballGround.id,
      gateway_name: 'TTLock Direct Wi-Fi (Школа №11 - Баскетбол)',
      ttlock_gateway_id: 'GW_SCHOOL11_BASKETBALL_02',
      status: 'online',
    },
  });

  console.log('🎉 Seeding completed! Users, grounds and gateways initialized safely.');
}

main()
  .catch((e) => {
    console.error('Seeding error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
