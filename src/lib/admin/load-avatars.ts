import {
  invalidateRegisterStaffAvatarCache,
  loadStaffAvatars as loadStaffAvatarsCore,
} from '@/lib/admin/staff-avatars.mjs';
import { listRegisterStaff, medusaConfigured, type RegisterStaffMember } from '@/lib/medusa-admin';

export { invalidateRegisterStaffAvatarCache };

/**
 * Server-side entrypoint for admin pages and API routes.
 * Wires Medusa register-staff reads through the shared `listRegisterStaff` / `medusaFetch`
 * client with a short timeout and failure backoff.
 */
export function loadStaffAvatars(
  env:
    | {
        DB?: D1Database;
        SOARD_DB?: D1Database;
        MEDUSA_BACKEND_URL?: string;
        MEDUSA_ADMIN_KEY?: string;
      }
    | undefined,
  options: {
    registerStaff?: RegisterStaffMember[];
    activeStaff?: Array<{ id: string; display_name: string; email?: string | null }>;
    medusaTimeoutMs?: number;
  } = {},
) {
  return loadStaffAvatarsCore(env, {
    ...options,
    fetchRegisterStaff:
      env && medusaConfigured(env) ? (signal) => listRegisterStaff(env, { signal }) : undefined,
  });
}
