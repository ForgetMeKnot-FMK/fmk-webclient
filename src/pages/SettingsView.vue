<script setup lang="ts">
import { api } from "@/lib/FMK/api";
import { useKnotsStore } from "@/stores/knots";
import { useProfileStore } from "@/stores/profile";
import { useSyncStore } from "@/stores/sync";
import { useToastsStore } from "@/stores/toasts";
import { useUserAttributesStore } from "@/stores/userAttributes";
import { Icon } from "@iconify/vue/offline";
import { formatTimeAgo } from "@vueuse/core";
import { computed, onMounted, ref, useTemplateRef } from "vue";

// --- Profile ---
const profile = useProfileStore();
const knots = useKnotsStore();
const userAttributes = useUserAttributesStore();
const joined = computed(() =>
  profile.profile ? new Date(profile.profile.created_at).toLocaleDateString() : "",
);
// Counts from the synced index (the knots and the user attributes)
const counts = computed(() => [
  { label: "Knots", value: knots.cards.length },
  { label: "Labels", value: Object.keys(userAttributes.data.knots.labels).length },
  { label: "Categories", value: Object.keys(userAttributes.data.knots.categories).length },
]);

// --- Sessions (GET /sessions): where the account is logged in ---
type SessionInfo = {
  id: string;
  device_label: string | null;
  browser: string;
  os: string;
  ip: string | null;
  created_at: string;
  last_used_at: string;
  current: boolean;
};
const sessions = ref<SessionInfo[] | null>(null);
// Only when the sessions couldn't load: failed actions show a toast
const error = ref("");
const toasts = useToastsStore();
const others = computed(() => (sessions.value ?? []).filter((s) => !s.current));
const deviceIcon = (s: SessionInfo) =>
  /mobile|phone/i.test(s.device_label ?? "")
    ? "lucide:smartphone"
    : /tablet/i.test(s.device_label ?? "")
      ? "lucide:tablet"
      : "lucide:monitor";
const describe = (s: SessionInfo) =>
  [s.browser, s.os].filter(Boolean).join(" on ") || s.device_label || "Unknown device";

async function loadSessions() {
  try {
    sessions.value = await api.get<SessionInfo[]>("/sessions");
    error.value = "";
  } catch {
    error.value = "Couldn't load your sessions.";
  }
}

onMounted(() => {
  profile.load();
  void loadSessions();
  // The counts need the index: up to date, as on the index page
  useSyncStore()
    .pull()
    .catch(() => {});
});

/**
 * Logs out another device: its session ends on the server, so the key cached
 * on that device can no longer reach the account.
 *
 * @param {SessionInfo} s The session to end
 */
async function endSession(s: SessionInfo) {
  try {
    await api.delete(`/sessions/${s.id}`);
    sessions.value = (sessions.value ?? []).filter((x) => x.id !== s.id);
  } catch {
    toasts.error("Couldn't log out that device.");
  }
}

const confirmAll = useTemplateRef<HTMLDialogElement>("confirmAll");
async function endOtherSessions() {
  try {
    await api.delete("/sessions");
    await loadSessions();
  } catch {
    toasts.error("Couldn't log out the other devices.");
  }
}
</script>

<template>
  <div class="h-full overflow-auto p-4">
    <div class="mx-auto flex max-w-2xl flex-col gap-6">
      <h1 class="text-2xl font-bold">Settings</h1>

      <section class="card card-border bg-base-100">
        <div class="card-body">
          <h2 class="card-title">Profile</h2>
          <div class="flex items-center gap-4">
            <div class="avatar avatar-placeholder">
              <div class="bg-neutral text-neutral-content w-16 rounded-full">
                <span v-if="profile.initials" class="text-xl">{{ profile.initials }}</span>
                <Icon v-else icon="lucide:user" class="size-6" />
              </div>
            </div>
            <div v-if="profile.profile" class="min-w-0">
              <p class="truncate text-lg font-semibold" data-profile-name>{{ profile.profile.name }}</p>
              <p class="truncate text-base-content/70">@{{ profile.profile.username }}</p>
              <p class="text-sm text-base-content/60">Joined {{ joined }}</p>
            </div>
            <span v-else class="loading loading-spinner"></span>
          </div>
          <div class="stats stats-vertical sm:stats-horizontal mt-2 border border-base-300">
            <div v-for="c in counts" :key="c.label" class="stat">
              <div class="stat-title">{{ c.label }}</div>
              <div class="stat-value text-2xl">{{ c.value }}</div>
            </div>
          </div>
        </div>
      </section>

      <section class="card card-border bg-base-100">
        <div class="card-body">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="card-title">Sessions</h2>
            <button
              class="btn btn-sm btn-error btn-outline"
              :disabled="!others.length"
              @click="confirmAll?.showModal()"
            >
              Log out all other devices
            </button>
          </div>
          <p class="text-sm text-base-content/70">
            Where your account is logged in. Log out a device you lost or no longer use: it then
            can't reach your knots, even with what it kept.
          </p>
          <div v-if="error" role="alert" class="alert alert-error alert-soft text-sm">{{ error }}</div>
          <span v-if="!sessions && !error" class="loading loading-spinner"></span>
          <ul v-else-if="sessions" class="list">
            <li v-for="s in sessions" :key="s.id" class="list-row items-center px-0" data-session>
              <Icon :icon="deviceIcon(s)" class="size-6 opacity-70" />
              <div class="min-w-0">
                <p class="flex flex-wrap items-center gap-2 font-semibold">
                  {{ describe(s) }}
                  <span v-if="s.current" class="badge badge-primary badge-sm">This device</span>
                </p>
                <p class="truncate text-sm text-base-content/70">
                  {{ s.ip ?? "Unknown IP" }} · active {{ formatTimeAgo(new Date(s.last_used_at)) }}
                  · since {{ new Date(s.created_at).toLocaleDateString() }}
                </p>
              </div>
              <button v-if="!s.current" class="btn btn-sm btn-ghost text-error" @click="endSession(s)">
                Log out
              </button>
            </li>
          </ul>
        </div>
      </section>
    </div>

    <dialog ref="confirmAll" class="modal">
      <div class="modal-box">
        <h3 class="text-lg font-bold">Log out all other devices?</h3>
        <p class="py-4">
          {{ others.length }} other session(s) will end. Those devices need your password to log in
          again. This device stays logged in.
        </p>
        <div class="modal-action">
          <form method="dialog" class="flex gap-2">
            <button class="btn">Cancel</button>
            <button class="btn btn-error" @click="endOtherSessions">Log out others</button>
          </form>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>
  </div>
</template>
