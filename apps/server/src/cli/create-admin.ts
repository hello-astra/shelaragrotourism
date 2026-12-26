/**
 * Creates the first administrator on a fresh installation. Adds nothing else and refuses to
 * run once an administrator exists: further staff accounts are created in Admin → Users.
 *
 *   ADMIN_EMAIL=… ADMIN_PASSWORD=… npm run create-admin            # from source
 *   ADMIN_EMAIL=… ADMIN_PASSWORD=… node dist/cli/create-admin.js   # from the build
 */
import { SYSTEM_ROLES } from '@hms/shared';
import type { Actor } from '@/core/context';
import { logger } from '@/core/logger';
import { connectMongo, disconnectMongo, syncIndexes } from '@/db/mongo';
import { User } from '@/modules/users/user.model';
import { createUser, ensureSystemRoles } from '@/modules/users/users.service';

const MIN_PASSWORD_LENGTH = 12;
const ACTOR: Actor = { type: 'SYSTEM', name: 'create-admin', permissions: ['*'], isStaff: true };

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const password = process.env.ADMIN_PASSWORD ?? '';
  const name = process.env.ADMIN_NAME?.trim() || 'Administrator';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Set ADMIN_EMAIL to a valid email address');
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`Set ADMIN_PASSWORD to at least ${MIN_PASSWORD_LENGTH} characters`);

  await connectMongo();
  await syncIndexes();
  await ensureSystemRoles();
  if (await User.exists({ roles: SYSTEM_ROLES.ADMIN })) throw new Error('An administrator already exists. Add staff in Admin → Users.');
  await createUser({ name, email, password, roles: [SYSTEM_ROLES.ADMIN] }, ACTOR);
  logger.info({ email }, 'administrator created');
}

main()
  .catch((err: Error) => {
    // eslint-disable-next-line no-console
    console.error(`create-admin failed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => disconnectMongo().catch(() => undefined));
