import { api } from "@/lib/FMK/api";
import { clearImages } from "@/lib/knotImages";
import { clearKnotCache } from "@/lib/knotCache";
import { clearShare } from "@/lib/shareInbox";
import { useKnotsStore } from "@/stores/knots";
import { useOutboxStore } from "@/stores/outbox";
import { useProfileStore } from "@/stores/profile";
import { useSessionStore } from "@/stores/session";
import { useSyncStore } from "@/stores/sync";
import { useUserAttributesStore } from "@/stores/userAttributes";

/**
 * Forgets the account's data on this device: decrypted knots and user
 * attributes in memory, the sync revision, the kept index, changes still
 * waiting to be sent (they must not go out under another account), the
 * images and knots kept on the device, and a share from another app not used yet.
 *
 * @returns {Promise<void>} Resolves once the waiting changes are gone
 */
export async function clearAccountData() {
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
 * Logs out: ends the session on the server, then forgets the account on this
 * device.
 *
 * 1. `POST /logout`, so the token is useless even if it was copied. Offline,
 *    this fails, and the session ends on the server when it expires.
 * 2. Forget the token and the master key, and the account's data
 *    (`clearAccountData`).
 *
 * @returns {Promise<void>} Resolves once everything is forgotten
 */
export async function logOut() {
  const session = useSessionStore();
  if (session.isLoggedIn) await api.post("/logout", undefined).catch(() => {});
  session.logout();
  await clearAccountData();
}
