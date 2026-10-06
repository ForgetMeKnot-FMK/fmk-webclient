import { api } from "@/lib/FMK/api";
import { defineStore } from "pinia";
import { computed, ref } from "vue";

// GET /user: who is logged in
export type Profile = { id: string; name: string; username: string; created_at: string };

/**
 * The logged-in user's profile (name, username, join date), for the avatar menu
 * and the settings page. Fetched once per login; not kept on the device.
 */
export const useProfileStore = defineStore("profile", () => {
  const profile = ref<Profile | null>(null);
  // Up to two initials of the name, for avatars ("Test One" gives "TO"); "" until loaded
  const initials = computed(() =>
    (profile.value?.name ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join(""),
  );
  let loading: Promise<void> | null = null;

  /**
   * Fetches the profile, once. Calls while it loads share the request. A failure
   * (offline) leaves it empty, and the next call tries again.
   *
   * @returns {Promise<void>} Resolves when loaded, or when it failed
   */
  function load() {
    if (profile.value) return Promise.resolve();
    loading ??= api
      .get<Profile>("/user")
      .then((p) => void (profile.value = p))
      .catch(() => {})
      .finally(() => (loading = null));
    return loading;
  }

  function clear() {
    profile.value = null;
  }

  return { profile, initials, load, clear };
});
