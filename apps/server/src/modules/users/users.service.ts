import { Types, type QueryFilter } from 'mongoose';
import { ALL_PERMISSIONS, SYSTEM_ROLES, WILDCARD_PERMISSION, type RoleDTO } from '@hms/shared';
import type { Actor } from '@/core/context';
import { hashPassword } from '@/core/crypto';
import { badRequest, conflict, isDuplicateKeyError, notFound, unprocessable } from '@/core/errors';
import { searchRegex } from '@/core/strings';
import { writeAudit } from '@/modules/audit/audit.service';
import { revokeAllSessions, toUserDTO, validatePasswordStrength } from '@/modules/auth/auth.service';
import { invalidateRoleCache } from './role-cache';
import { Role } from './role.model';
import { User, type UserDoc } from './user.model';

/* ═════════════ Users ═════════════ */

export async function listUsers(q: { q?: string; role?: string; status?: string; staff?: boolean; page: number; pageSize: number }) {
  const filter: QueryFilter<UserDoc> = {};
  if (q.q) filter.$or = [{ name: searchRegex(q.q) }, { email: searchRegex(q.q) }, { phone: searchRegex(q.q) }];
  if (q.role) filter.roles = q.role;
  if (q.status) filter.status = q.status as UserDoc['status'];
  if (q.staff !== undefined) {
    const staffRoles = (await Role.find({ isStaff: true }, { key: 1 }).lean()).map((r) => r.key);
    filter.roles = q.staff ? { $in: staffRoles } : { $nin: staffRoles };
  }
  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(),
    User.countDocuments(filter),
  ]);
  return { items: await Promise.all(items.map(toUserDTO)), total, page: q.page, pageSize: q.pageSize };
}

async function assertRolesExist(roles: string[]) {
  const found = await Role.countDocuments({ key: { $in: roles } });
  if (found !== new Set(roles).size) throw badRequest('UNKNOWN_ROLE', 'One or more roles do not exist');
}

async function activeAdminCount(excludeUserId?: string) {
  return User.countDocuments({ roles: SYSTEM_ROLES.ADMIN, status: 'ACTIVE', ...(excludeUserId ? { _id: { $ne: new Types.ObjectId(excludeUserId) } } : {}) });
}

export async function createUser(input: { name: string; email: string; phone?: string; password: string; roles: string[] }, actor: Actor) {
  validatePasswordStrength(input.password, input.email);
  await assertRolesExist(input.roles);
  try {
    const user = await User.create({ ...input, email: input.email.toLowerCase(), passwordHash: await hashPassword(input.password) });
    await writeAudit({ actor, action: 'user.created', entityType: 'User', entityId: String(user._id), entityRef: user.email, summary: `Created user ${user.email} (${input.roles.join(', ')})` });
    return toUserDTO(user.toObject());
  } catch (err) {
    if (isDuplicateKeyError(err, 'email')) throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
    throw err;
  }
}

export async function updateUser(id: string, patch: { name?: string; phone?: string | null; roles?: string[]; status?: 'ACTIVE' | 'DISABLED' }, actor: Actor) {
  const user = await User.findById(id).lean();
  if (!user) throw notFound('User');
  if (patch.roles) await assertRolesExist(patch.roles);
  const losingAdmin =
    (patch.roles && user.roles.includes(SYSTEM_ROLES.ADMIN) && !patch.roles.includes(SYSTEM_ROLES.ADMIN)) ||
    (patch.status === 'DISABLED' && user.roles.includes(SYSTEM_ROLES.ADMIN));
  if (losingAdmin && (await activeAdminCount(id)) === 0) throw unprocessable('LAST_ADMIN', 'At least one active administrator is required');
  if (id === actor.userId && patch.status === 'DISABLED') throw unprocessable('SELF_DISABLE', 'You cannot disable your own account');
  const updated = await User.findByIdAndUpdate(
    id,
    { $set: { ...patch, ...(patch.phone !== undefined ? { phone: patch.phone || undefined } : {}) } },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  if (patch.status === 'DISABLED' || patch.roles) await revokeAllSessions(id, 'account changed by administrator');
  await writeAudit({ actor, action: 'user.updated', entityType: 'User', entityId: id, entityRef: user.email, summary: `Updated user ${user.email}`, before: { name: user.name, roles: user.roles, status: user.status }, after: { name: updated!.name, roles: updated!.roles, status: updated!.status } });
  return toUserDTO(updated!);
}

export async function adminResetPassword(id: string, password: string, actor: Actor) {
  const user = await User.findById(id).lean();
  if (!user) throw notFound('User');
  validatePasswordStrength(password, user.email);
  await User.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() } });
  await revokeAllSessions(id, 'password reset by administrator');
  await writeAudit({ actor, action: 'user.password_reset', entityType: 'User', entityId: id, entityRef: user.email, summary: `Password reset for ${user.email}` });
}

/* ═════════════ Roles ═════════════ */

function toRoleDTO(r: { _id: Types.ObjectId; key: string; name: string; description?: string; permissions: string[]; isSystem: boolean; isStaff: boolean }, userCount?: number): RoleDTO {
  return { _id: String(r._id), key: r.key, name: r.name, description: r.description, permissions: r.permissions, isSystem: r.isSystem, isStaff: r.isStaff, userCount };
}

function validatePermissions(permissions: string[]) {
  const invalid = permissions.filter((p) => p !== WILDCARD_PERMISSION && !(ALL_PERMISSIONS as string[]).includes(p));
  if (invalid.length) throw badRequest('UNKNOWN_PERMISSION', `Unknown permissions: ${invalid.join(', ')}`);
}

export async function listRoles(): Promise<RoleDTO[]> {
  const [roles, counts] = await Promise.all([
    Role.find().sort({ isSystem: -1, name: 1 }).lean(),
    User.aggregate<{ _id: string; n: number }>([{ $unwind: '$roles' }, { $group: { _id: '$roles', n: { $sum: 1 } } }]),
  ]);
  const byKey = new Map(counts.map((c) => [c._id, c.n]));
  return roles.map((r) => toRoleDTO(r, byKey.get(r.key) ?? 0));
}

export async function createRole(input: { key: string; name: string; description?: string; permissions: string[]; isStaff: boolean }, actor: Actor) {
  validatePermissions(input.permissions);
  if (input.permissions.includes(WILDCARD_PERMISSION)) throw badRequest('INVALID_PERMISSION', 'Only the ADMIN role can hold every permission');
  try {
    const role = await Role.create({ ...input, isSystem: false });
    invalidateRoleCache();
    await writeAudit({ actor, action: 'role.created', entityType: 'Role', entityId: String(role._id), entityRef: role.key, summary: `Created role ${role.key}`, after: { permissions: role.permissions } });
    return toRoleDTO(role.toObject());
  } catch (err) {
    if (isDuplicateKeyError(err, 'key')) throw conflict('DUPLICATE_ROLE', 'A role with this key already exists');
    throw err;
  }
}

export async function updateRole(id: string, patch: { name?: string; description?: string; permissions?: string[]; isStaff?: boolean }, actor: Actor) {
  const role = await Role.findById(id).lean();
  if (!role) throw notFound('Role');
  if (role.isSystem && (patch.permissions || patch.isStaff !== undefined)) {
    throw unprocessable('SYSTEM_ROLE', 'Permissions of system roles cannot be changed; create a custom role instead');
  }
  if (patch.permissions) {
    validatePermissions(patch.permissions);
    if (patch.permissions.includes(WILDCARD_PERMISSION)) throw badRequest('INVALID_PERMISSION', 'Only the ADMIN role can hold every permission');
  }
  const updated = await Role.findByIdAndUpdate(id, { $set: patch }, { returnDocument: 'after' }).lean();
  invalidateRoleCache();
  await writeAudit({ actor, action: 'role.updated', entityType: 'Role', entityId: id, entityRef: role.key, summary: `Updated role ${role.key}`, before: { permissions: role.permissions, isStaff: role.isStaff }, after: { permissions: updated!.permissions, isStaff: updated!.isStaff } });
  return toRoleDTO(updated!);
}

export async function deleteRole(id: string, actor: Actor) {
  const role = await Role.findById(id).lean();
  if (!role) throw notFound('Role');
  if (role.isSystem) throw unprocessable('SYSTEM_ROLE', 'System roles cannot be deleted');
  const users = await User.countDocuments({ roles: role.key });
  if (users) throw conflict('ROLE_IN_USE', `This role is assigned to ${users} user(s)`);
  await Role.deleteOne({ _id: role._id });
  invalidateRoleCache();
  await writeAudit({ actor, action: 'role.deleted', entityType: 'Role', entityId: id, entityRef: role.key, summary: `Deleted role ${role.key}` });
}

/** Creates the system roles if missing (idempotent; run at start-up and by create-admin). */
export async function ensureSystemRoles(): Promise<void> {
  await Role.updateOne(
    { key: SYSTEM_ROLES.ADMIN },
    { $setOnInsert: { key: SYSTEM_ROLES.ADMIN, name: 'Administrator', description: 'Full access to every module', permissions: [WILDCARD_PERMISSION], isSystem: true, isStaff: true } },
    { upsert: true },
  );
  await Role.updateOne(
    { key: SYSTEM_ROLES.GUEST },
    { $setOnInsert: { key: SYSTEM_ROLES.GUEST, name: 'Guest', description: 'Website customer: bookings, feedback and cancellation requests', permissions: [], isSystem: true, isStaff: false } },
    { upsert: true },
  );
  invalidateRoleCache();
}
