import { api } from "@/lib/FMK/api";
import { defineStore } from "pinia";
import { computed, ref } from "vue";

/**
 * Response to the GET `/user` request.
 *
 * Represents the currently logged in user.
 */
export type Profile = { id: string; name: string; username: string; created_at: string };

/**
 * The logged-in user's profile (name, username, join date), for the avatar menu
 * and the settings page. Fetched once per login; not kept on the device.
 */

/**
 * The User Profile, for the avatar menu and the settings page.
 *
 * Contains data like the name, username, join date, etc.
 * This data is fetched once per login, but will not be kept on-device.
 */
export const useProfileStore = defineStore("profile", () => {
  const profile = ref<Profile | null>(null);
  /**
   * Up to 2 initials, extracted from the name, for the avatar.
   */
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
   * For each login, the user's profile is fetched once.
   *
   * If its currently loading (i.e. the request is still ongoing),
   * any calls made to `load` will not send an extra request.
   *
   * If the profile is already loaded, we do not send a request to the server.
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

  /**
   * Clear out the profile data from the local state
   */
  function clear() {
    profile.value = null;
  }

  return { profile, initials, load, clear };
});
