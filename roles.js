// roles.js
// Single source of truth for who can open the admin dashboard.
// The list comes from ADMIN_EMAILS in .env (via env.generated.js).
// Keep it in sync with isAdmin() in firestore.rules.
import { ENV } from "./env.generated.js";

export const ADMIN_EMAILS = ENV.ADMIN_EMAILS;

export function isAdmin(user) {
  if (!user || !user.email) return false;
  const email = user.email.toLowerCase();
  return ADMIN_EMAILS.some((entry) => entry.toLowerCase() === email);
}
