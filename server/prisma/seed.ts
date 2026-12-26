/**
 * Idempotent development seed for Krikbuzz Live.
 *
 * Creates (or leaves untouched if already present):
 *   - Demo match with id `demo`
 *   - Innings 1 for the demo match
 *   - A demo ADMIN user
 *
 * Every write is an upsert keyed on a unique column, so running this repeatedly
 * never creates duplicates. No ball events are generated here.
 *
 * Run with: npm run db:seed
 */
import { MatchStatus, PrismaClient, Role } from '@prisma/client';
import dotenv from 'dotenv';
import { hashPassword } from '../src/utils/password';

dotenv.config();

const prisma = new PrismaClient();

const DEMO_MATCH = {
  id: 'demo',
  title: 'India vs Australia – 3rd T20I (Demo)',
  teamA: 'India',
  teamB: 'Australia',
  venue: 'Melbourne Cricket Ground, Melbourne',
} as const;

function requireDevAdminCredentials(): { email: string; password: string } {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed a demo admin user when NODE_ENV=production.');
  }

  const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@krikbuzz.dev';
  const password = process.env.SEED_ADMIN_PASSWORD;

  if (!password || password.length < 8) {
    throw new Error(
      'SEED_ADMIN_PASSWORD must be set (min 8 chars) in server/.env to seed the demo admin user.'
    );
  }
  return { email, password };
}

async function main(): Promise<void> {
  const admin = requireDevAdminCredentials();

  const match = await prisma.match.upsert({
    where: { id: DEMO_MATCH.id },
    create: {
      ...DEMO_MATCH,
      status: MatchStatus.UPCOMING,
      currentInnings: 1,
    },
    // Keep descriptive fields in sync; never reset live state (status/innings) on re-seed.
    update: {
      title: DEMO_MATCH.title,
      teamA: DEMO_MATCH.teamA,
      teamB: DEMO_MATCH.teamB,
      venue: DEMO_MATCH.venue,
    },
  });

  const innings = await prisma.innings.upsert({
    where: { matchId_inningsNumber: { matchId: match.id, inningsNumber: 1 } },
    create: {
      matchId: match.id,
      inningsNumber: 1,
      battingTeam: DEMO_MATCH.teamA,
      bowlingTeam: DEMO_MATCH.teamB,
    },
    update: {},
  });

  // Password is hashed only on first creation; re-seeding does not rotate it.
  const adminUser = await prisma.user.upsert({
    where: { email: admin.email },
    create: {
      name: 'Krikbuzz Admin',
      email: admin.email,
      passwordHash: await hashPassword(admin.password),
      role: Role.ADMIN,
    },
    update: { role: Role.ADMIN },
  });

  console.log('[Seed] Match:   ', { id: match.id, title: match.title, status: match.status });
  console.log('[Seed] Innings: ', {
    id: innings.id,
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam,
  });
  console.log('[Seed] Admin:   ', { id: adminUser.id, email: adminUser.email, role: adminUser.role });
}

main()
  .then(() => console.log('[Seed] Completed successfully.'))
  .catch((error: unknown) => {
    // Prisma errors are multi-line; the last non-empty line carries the actual cause.
    const reason =
      error instanceof Error
        ? (error.message.split('\n').map((line) => line.trim()).filter(Boolean).pop() ?? error.name)
        : String(error);
    console.error('[Seed] Failed:', reason);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
