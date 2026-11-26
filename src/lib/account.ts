import { api } from "@/lib/FMK/api";
import { clearKnotCache } from "@/lib/knotCache";
import { clearImages } from "@/lib/knotImages";
import { clearShare } from "@/lib/shareInbox";
import { useKnotsStore } from "@/stores/knots";
import { useOutboxStore } from "@/stores/outbox";
import { useProfileStore } from "@/stores/profile";
import { useSessionStore } from "@/stores/session";
import { useSyncStore } from "@/stores/sync";
import { useUserAttributesStore } from "@/stores/userAttributes";

/**
 * Clears the account's data from the current device
 *
 * Responsible for clearing:
 * + Decrypted knots and user attributes in memory
 * + Sync revision
 * + Knot index
 * + Pending unsent changes (which must not go out under another account)
 * + Images and knots kept on-device
 * + Any unused share that were handed over from another app (PWA)
 *
 * @returns {Promise<void>} Resolves once the waiting changes are gone
 */
export async function clearAccountData(): Promise<void> {
  useKnotsStore().clear();
  useUserAttributesStore().clear();
  useSyncStore().clear();
  useProfileStore().clear();
  await useOutboxStore().clear();
  await clearImages();
  await clearShare();
  await clearKnotCache();
}

/**
 * Logs the current user out
 *
 * Does the following:
 * 1. Ends the session on the server
 * 2. Forgets the account on the current device.
 *
 * Steps:
 * 1. Send a POST request to `/logout`, so the copies of the token are rendered useless.
 *    This will fail if we are offline, in which case we need to rely on the natural expiration
 *    of the token on the server.
 * 2. Clear the session token.
 * 3. Clear the master key, and the account's data (see `clearAccountData`).
 *
 * @returns {Promise<void>} Resolves once everything is cleared
 */
export async function logOut(): Promise<void> {
  const session = useSessionStore();
  if (session.isLoggedIn) await api.post("/logout", undefined).catch(() => {});
  session.logout();
  await clearAccountData();
}
