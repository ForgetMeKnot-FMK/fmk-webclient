import { b64dec, b64enc, b64enc_urlsafe } from "@/lib/FMK/crypto";
import { useLocalStorage } from "@vueuse/core";
import { useCookies } from "@vueuse/integrations/useCookies";
import { defineStore } from "pinia";
import { computed, ref } from "vue";

const SESSION_COOKIE = "session";
const COOKIE_OPTIONS = { path: "/", secure: false, sameSite: "strict" } as const;

export const useSessionStore = defineStore("session", () => {
  // Requires `await sodium.ready` before the store is used (see main.ts)

  const cookies = useCookies([SESSION_COOKIE]);

  // --- Session token: plaintext in a cookie (JS-readable anyway, since it's sent as a Bearer header) ---
  const sessionId = ref<string | null>(cookies.get<string | undefined>(SESSION_COOKIE) ?? null);

  function setSession(token: Uint8Array) {
    // MUST use the same base64 variant the server hashed at creation:
    // server did base64.RawURLEncoding (URL-safe, NO padding) → use URLSAFE_NO_PADDING here,
    // or the sha256(tokenHash) lookup will never match and every request 401s.
    const id = b64enc_urlsafe(token /* URLSAFE_NO_PADDING */);
    // Kept for a month, like the server's session, so reopening the browser doesn't log out
    const expires = new Date();
    expires.setMonth(expires.getMonth() + 1);
    cookies.set(SESSION_COOKIE, id, { ...COOKIE_OPTIONS, expires });
    sessionId.value = id;
  }

  function clearSession() {
    cookies.remove(SESSION_COOKIE, COOKIE_OPTIONS);
    sessionId.value = null;
  }

  // --- masterKey: base64 in localStorage, decoded bytes in memory ---
  const masterKey = useLocalStorage<Uint8Array | null>("masterKey", null, {
    serializer: { read: b64dec, write: (v) => (v ? b64enc(v) : "") },
  });

  function setMasterKey(key: Uint8Array) {
    masterKey.value = key;
  }

  function clearMasterKey() {
    masterKey.value = null;
  }

  // --- Helpers ---
  const isLoggedIn = computed(() => !!sessionId.value);
  const authHeaders = computed(
    (): Record<string, string> =>
      sessionId.value ? { Authorization: `Bearer ${sessionId.value}` } : {},
  );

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
    logout,
  };
});
