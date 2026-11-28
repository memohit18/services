import type { Prisma, UserPermission } from '@prisma/client';

export type PermissionEntryView = {
  name: string;
  permission: boolean | string;
};

export type UserPermissionView = {
  id: string;
  userId: string;
  permissions: PermissionEntryView[];
  createdAt: string;
  updatedAt: string;
};

function asPermissionEntries(value: Prisma.JsonValue): PermissionEntryView[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return null;
      }
      const record = item as Record<string, unknown>;
      const name = typeof record.name === 'string' ? record.name.trim() : '';
      if (!name) {
        return null;
      }

      const raw = record.permission;
      if (typeof raw === 'boolean' || typeof raw === 'string') {
        return { name, permission: raw };
      }

      return { name, permission: Boolean(raw) };
    })
    .filter((item): item is PermissionEntryView => item !== null);
}

export function toUserPermissionView(row: UserPermission): UserPermissionView {
  return {
    id: row.id,
    userId: row.userId,
    permissions: asPermissionEntries(row.permissions),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toPermissionsJson(
  entries: PermissionEntryView[],
): Prisma.InputJsonValue {
  return entries.map((entry) => ({
    name: entry.name,
    permission: entry.permission,
  })) as Prisma.InputJsonValue;
}
