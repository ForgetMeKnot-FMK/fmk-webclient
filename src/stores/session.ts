import { b64dec, b64enc, b64enc_urlsafe } from "@/lib/FMK/crypto";
import { useEventListener } from "@vueuse/core";
import { useCookies } from "@vueuse/integrations/useCookies";
import { defineStore } from "pinia";
import { computed, ref, shallowRef } from "vue";

const SESSION_COOKIE = "session";
const MASTER_KEY = "masterKey";
// Tabs hand the master key to new tabs over this channel (without "Remember me")
const KEY_CHANNEL = "fmk-session";
const KEY_WAIT_MS = 500;
// Secure (sent over HTTPS only) whenever the app itself is on HTTPS. Over plain HTTP (the dev
// server on a LAN or Tailscale address, e2e tests) a Secure cookie couldn't be set at all
const COOKIE_OPTIONS = {
  path: "/",
  secure: window.location.protocol === "https:",
  sameSite: "strict",
} as const;

export const useSessionStore = defineStore("session", () => {
  // Requires `await sodium.ready` before the store is used (see main.ts)

  const cookies = useCookies([SESSION_COOKIE]);

  // --- Session token: plaintext in a cookie (JS-readable anyway, since it's sent as a Bearer header) ---
  const sessionId = ref<string | null>(cookies.get<string | undefined>(SESSION_COOKIE) ?? null);

  /**
   * Stores the session token in the `session` cookie.
   *
   * With "Remember me" the cookie lasts a month, like the server's session.
   * Without it, it has no expiry, so it ends when the browser closes (the
   * server's session ends after a day).
   *
   * The token must be encoded as URL-safe base64 without padding. The server hashed
   * that form, so any other form makes every request fail with 401.
   *
   * @param {Uint8Array} token The session id, from the login answer
   * @param {boolean} remember "Remember me" was ticked
   */
  function setSession(token: Uint8Array, remember: boolean) {
    // MUST use the same base64 variant the server hashed at creation:
    // server did base64.RawURLEncoding (URL-safe, NO padding) → use URLSAFE_NO_PADDING here,
    // or the sha256(tokenHash) lookup will never match and every request 401s.
    const id = b64enc_urlsafe(token /* URLSAFE_NO_PADDING */);
    const expires = new Date();
    expires.setMonth(expires.getMonth() + 1);
    cookies.set(SESSION_COOKIE, id, { ...COOKIE_OPTIONS, ...(remember && { expires }) });
    sessionId.value = id;
  }

  function clearSession() {
    cookies.remove(SESSION_COOKIE, COOKIE_OPTIONS);
    sessionId.value = null;
  }

  // --- masterKey: base64 in localStorage ("Remember me") or sessionStorage (this tab only),
  // decoded bytes in memory. Storage that can't be used (blocked) leaves it in memory only ---
  const stored = (area: () => Storage) => {
    try {
      return area().getItem(MASTER_KEY);
    } catch {
      return null;
    }
  };
  const write = (area: () => Storage, value: string | null) => {
    try {
      if (value === null) area().removeItem(MASTER_KEY);
      else area().setItem(MASTER_KEY, value);
    } catch {
      // Blocked storage: the key stays in memory, for this page only
    }
  };
  const local = () => localStorage;
  const tab = () => sessionStorage;
  const initialKey = stored(local) ?? stored(tab);
  const masterKey = shallowRef<Uint8Array | null>(initialKey ? b64dec(initialKey) : null);

  /**
   * Keeps the master key: on the device with "Remember me", for this tab only
   * without it (another tab can ask for it, see `restore`).
   *
   * @param {Uint8Array} key The master key
   * @param {boolean} remember "Remember me" was ticked
   */
  function setMasterKey(key: Uint8Array, remember: boolean) {
    masterKey.value = key;
    write(remember ? local : tab, b64enc(key));
    write(remember ? tab : local, null);
  }

  function clearMasterKey() {
    masterKey.value = null;
    write(local, null);
    write(tab, null);
  }

  // Another tab logged in or out with "Remember me": follow it
  useEventListener(window, "storage", (e) => {
    if (e.key !== MASTER_KEY || e.storageArea !== localStorage) return;
    masterKey.value = e.newValue ? b64dec(e.newValue) : stored(tab) ? masterKey.value : null;
  });

  // --- Without "Remember me", each tab keeps the key in its own sessionStorage. A new tab
  // asks the open ones for it (same origin only) ---
  const channel = "BroadcastChannel" in window ? new BroadcastChannel(KEY_CHANNEL) : null;
  channel?.addEventListener("message", (e: MessageEvent) => {
    if (e.data?.type !== "need-key" || !masterKey.value || e.data.session !== sessionId.value) return;
    channel.postMessage({ type: "key", session: sessionId.value, key: b64enc(masterKey.value) });
  });

  /**
   * Run before the app starts. With a session cookie but no master key (a new
   * tab, logged in without "Remember me"), asks the open tabs for the key.
   *
   * 1. Nothing to do with no session, or with the key at hand.
   * 2. Ask the other tabs (BroadcastChannel). One with the same session sends
   *    its key, which this tab keeps in its own sessionStorage.
   * 3. No answer within half a second: no tab has the key, so the session is
   *    of no use here. Forget it: the user logs in again.
   *
   * Example: logged in without "Remember me", the user opens a knot in a new
   * tab. That tab gets the key from the first one and opens without a login.
   *
   * @returns {Promise<void>} Resolves when this tab has the key, or has given up on it
   */
  async function restore() {
    if (!sessionId.value || masterKey.value) return;
    const key = await new Promise<string | null>((resolve) => {
      if (!channel) return resolve(null);
      const done = (value: string | null) => {
        clearTimeout(timer);
        channel.removeEventListener("message", onMessage);
        resolve(value);
      };
      const onMessage = (e: MessageEvent) =>
        e.data?.type === "key" && e.data.session === sessionId.value && done(e.data.key);
      const timer = setTimeout(() => done(null), KEY_WAIT_MS);
      channel.addEventListener("message", onMessage);
      channel.postMessage({ type: "need-key", session: sessionId.value });
    });
    if (key) setMasterKey(b64dec(key), false);
    else clearSession();
  }

  // --- Helpers ---
  const isLoggedIn = computed(() => !!sessionId.value);
  const authHeaders = computed(
    (): Record<string, string> =>
      sessionId.value ? { Authorization: `Bearer ${sessionId.value}` } : {},
  );

  /**
   * The server rejected a session token (401). Ends the session, unless a newer
   * one is already in use. The master key stays, so changes waiting to be sent
   * can still go out after the same user logs in again (see LoginView).
   *
   * 1. A token that is no longer ours (an answer that came in late): nothing to do.
   * 2. The cookie has a newer token (another tab logged in again): use it.
   * 3. Otherwise forget the token.
   *
   * Example: tab B logs in again. The server drops tab A's session. Tab A's next
   * save gets a 401, and tab A takes B's token from the cookie.
   *
   * @param {string | undefined} rejected The Bearer header the server rejected
   * @returns {boolean} True if the session ended (the user must log in again)
   */
  function expire(rejected: string | undefined) {
    if (!rejected || rejected !== authHeaders.value.Authorization) return false;
    const latest = cookies.get<string | undefined>(SESSION_COOKIE);
    if (latest && latest !== sessionId.value) {
      sessionId.value = latest;
      return false;
    }
    clearSession();
    return true;
  }

  function logout() {
    clearSession();
    clearMasterKey();
  }

  return {
    masterKey,
    isLoggedIn,
    authHeaders,
    setSession,
    clearSession,
    setMasterKey,
    clearMasterKey,
    restore,
    expire,
    logout,
  };
});
