import { b64dec, b64enc, b64enc_urlsafe } from "@/lib/FMK/crypto";
import { useEventListener } from "@vueuse/core";
import { useCookies } from "@vueuse/integrations/useCookies";
import { defineStore } from "pinia";
import { computed, ref, shallowRef } from "vue";

const SESSION_COOKIE = "session";
const MASTER_KEY = "masterKey";

/* Already-open browser tabs will talk to new tabs to share the master key over a channel */
const KEY_CHANNEL = "fmk-session";
const KEY_WAIT_MS = 500;

/* Cookies are secure when using HTTPS, but not on plain HTTP (local dev server and e2e tests) */
const COOKIE_OPTIONS = {
  path: "/",
  secure: window.location.protocol === "https:",
  sameSite: "strict",
} as const;

export const useSessionStore = defineStore("session", () => {
  const cookies = useCookies([SESSION_COOKIE]);

  /**
   * Session ID/token
   *
   * Plaintext in a cookie, to be sent as a Bearer header.
   * We either initialize it to the value found in the cookies, or to `null` if not found.
   */
  const sessionId = ref<string | null>(cookies.get<string | undefined>(SESSION_COOKIE) ?? null);

  /**
   * Stores the session token in the `session` cookie.
   *
   * With "Remember me" the cookie lasts a month, like the server's session.
   * Without it:
   * + It has no expiry on the client, so it ends when the browser closes.
   * + Also on the server's side, the session ends after a day.
   *
   * Note: The token is passed in raw here, it's then encoded in URL-safe base64 without padding.
   *
   * @param {Uint8Array} token The session id, from the login answer
   * @param {boolean} remember "Remember me" was ticked (on the login form)
   */
  function setSession(token: Uint8Array, remember: boolean) {
    /**
     * Notes:
     * + Base64 variant MUST match the server's base64 variant hashed during session creation
     * + If not, the client will get 401 errors, as we would end up comparing different hashes
     * + So we use base64.RawURLEncoding (URL-safe, NO padding) here to match the server
     */

    const id = b64enc_urlsafe(token);
    const expires = new Date();
    expires.setMonth(expires.getMonth() + 1);
    cookies.set(SESSION_COOKIE, id, { ...COOKIE_OPTIONS, ...(remember && { expires }) });
    sessionId.value = id;
  }

  function clearSession() {
    cookies.remove(SESSION_COOKIE, COOKIE_OPTIONS);
    sessionId.value = null;
  }

  /**
   * Fetches the stored `masterKey`, `null` if not set
   *
   * The master key can be stored, in base64 encoded form, either:
   * + in localStorage (when "Remember me" was set), or
   * + in sessionStorage (this tab only, i.e. when "Remember me" was not set)
   *
   * Notes:
   * + The masterKey bytes in memory are in decoded form
   * + If the storage was blocked, we use only the memory, and neither of the above options
   */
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
      /**
       * If we reached here, it means storage was blocked
       * When this happens, the key will remain in memory, for this page only
       */
    }
  };
  const local = () => localStorage;
  const tab = () => sessionStorage;
  const initialKey = stored(local) ?? stored(tab);
  const masterKey = shallowRef<Uint8Array | null>(initialKey ? b64dec(initialKey) : null);

  /**
   * Keep the master key
   *
   * Notes:
   * + The master key is kept on-device if "Remember me" is set
   * + It's kept for this tab only if not
   * + In whichever storage the key was written, it's removed on the other one
   *
   * @param {Uint8Array} key The master key
   * @param {boolean} remember "Remember me" was ticked
   */
  function setMasterKey(key: Uint8Array, remember: boolean) {
    masterKey.value = key;
    write(remember ? local : tab, b64enc(key));
    write(remember ? tab : local, null);
  }

  /**
   * Clears the master key across all of the following:
   * + Local refs
   * + localStorage
   * + sessionStorage
   */
  function clearMasterKey() {
    masterKey.value = null;
    write(local, null);
    write(tab, null);
  }

  /**
   * When another tab has logged in or out with "Remember me", we follow that.
   *
   * Notes:
   * + This event listener will fire on changes done to the key in localStorage (on other tabs)
   * + If a tab has its own sessionStorage copy of the key, it's not affected when the key is removed
   *   from localStorage
   */
  useEventListener(window, "storage", (e) => {
    if (e.key !== MASTER_KEY || e.storageArea !== localStorage) return;
    masterKey.value = e.newValue ? b64dec(e.newValue) : stored(tab) ? masterKey.value : null;
  });

  /**
   * When we do not have "Remember me" set, each tab keeps the key in its own sessionStorage.
   * Whenever a new tab opens, it asks the existing tabs for the key (see `restore`).
   *
   * Note: "Remember me" tabs answer the request too, as they also have it in memory.
   */
  const channel = "BroadcastChannel" in window ? new BroadcastChannel(KEY_CHANNEL) : null;
  channel?.addEventListener("message", (e: MessageEvent) => {
    if (e.data?.type !== "need-key" || !masterKey.value || e.data.session !== sessionId.value)
      return;
    channel.postMessage({ type: "key", session: sessionId.value, key: b64enc(masterKey.value) });
  });

  /**
   * Must run before the app starts.
   *
   * With a session cookie but no master key, a fresh tab asks existing tabs for the key.
   *
   * Steps:
   * + If there is no session, or if the current tab already has the key, it does nothing
   * + If the browser does not have a BroadcastChannel, the session is cleared
   * + Otherwise, ask other tabs via a BroadcastChannel for the key
   * + If the other tabs are on the same session, they send a key back here
   * + If no answer is received within half a second, it means no tab has the key
   * + If a key is found, it is stored in the current tab's sessionStorage
   * + If not, the session is of no use here, and the user must log in again
   *
   * Example case:
   * 1. User logged in without "Remember me"
   * 2. User opens a knot in a new tab
   * 3. That tab gets the key from the first one, and the new tab does not ask for a login
   *
   * @returns {Promise<void>} Resolves when this tab has the key, or has given up on it
   */
  async function restore(): Promise<void> {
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

  /* Helper functions */
  const isLoggedIn = computed(() => !!sessionId.value);
  const authHeaders = computed(
    (): Record<string, string> =>
      sessionId.value ? { Authorization: `Bearer ${sessionId.value}` } : {},
  );

  /**
   * When the server rejected a session token (401), ends the session,
   * unless a newer one is already in use.
   *
   * This does NOT clear out the masterKey, as the device may have stored edits locally,
   * which need to be sent to the server on the next login.
   *
   * The old session is replaced only if it's the same user, browser, and IP
   *
   * Notes:
   * 1. If the rejected header is missing,
   *    or is not the one in use now (stale token),
   *    then we do nothing here.
   * 2. If the cookie has a newer token (another tab logged in again), we use that one.
   * 3. Otherwise, we can forget the token.
   *
   * Example case:
   * + Tab A and Tab B are two tabs, where Tab A has already logged in
   * + Tab B logs in again
   * + The server will drop tab A's session
   * + Tab A's next "save" request will get a 401 error response from the API
   * + Tab A will take Tab B's token from the cookie
   *
   * @param {string | undefined} rejected The Bearer header the server rejected
   * @returns {boolean} True if the session ended (the user must log in again)
   */
  function expire(rejected: string | undefined): boolean {
    if (!rejected || rejected !== authHeaders.value.Authorization) return false;
    const latest = cookies.get<string | undefined>(SESSION_COOKIE);
    if (latest && latest !== sessionId.value) {
      sessionId.value = latest;
      return false;
    }
    clearSession();
    return true;
  }

  /**
   * Logs out of the current session
   *
   * Steps:
   * + On the cookies, clear the session token
   * + Across local refs, localStorage, and sessionStorage, clear the master key
   */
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
