import { Role } from './role.model';

/**
 * Small in-process cache of role → permissions. Roles change rarely; entries
 * expire after 30 s so other API nodes pick up edits quickly, and the node that
 * edits a role invalidates immediately.
 */
interface CachedRole {
  permissions: string[];
  isStaff: boolean;
}

let cache: Map<string, CachedRole> | null = null;
let loadedAt = 0;
const TTL_MS = 30_000;

async function load(): Promise<Map<string, CachedRole>> {
  if (cache && Date.now() - loadedAt < TTL_MS) return cache;
  const roles = await Role.find({}, { key: 1, permissions: 1, isStaff: 1 }).lean();
  cache = new Map(roles.map((r) => [r.key, { permissions: r.permissions, isStaff: r.isStaff }]));
  loadedAt = Date.now();
  return cache;
}

export function invalidateRoleCache(): void {
  cache = null;
}

export async function resolveRoles(roleKeys: string[]): Promise<{ permissions: string[]; isStaff: boolean }> {
  const roles = await load();
  const permissions = new Set<string>();
  let isStaff = false;
  for (const key of roleKeys) {
    const role = roles.get(key);
    if (!role) continue;
    role.permissions.forEach((p) => permissions.add(p));
    if (role.isStaff) isStaff = true;
  }
  return { permissions: [...permissions], isStaff };
}
