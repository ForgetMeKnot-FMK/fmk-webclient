<script setup lang="ts">
import KnotLoader from "@/components/KnotLoader.vue";
import AuthProgress from "@/components/AuthProgress.vue";
import { api, changePassword, type AuthStep, type PasswordChangeError } from "@/lib/FMK/api";
import { useSessionStore } from "@/stores/session";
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
  { label: "Knots tied", value: knots.cards.length },
  { label: "Ribbons", value: Object.keys(userAttributes.data.knots.labels).length },
  { label: "Baskets", value: Object.keys(userAttributes.data.knots.categories).length },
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
const current = computed(() => (sessions.value ?? []).find((s) => s.current) ?? null);
const others = computed(() => (sessions.value ?? []).filter((s) => !s.current));
// This device first, then the others (most recently used first, as the server sends them)
const ordered = computed(() => [...(current.value ? [current.value] : []), ...others.value]);
const deviceIcon = (s: SessionInfo) =>
  /mobile|phone/i.test(s.device_label ?? "")
    ? "lucide:smartphone"
    : /tablet/i.test(s.device_label ?? "")
      ? "lucide:tablet"
      : "lucide:monitor";
const describe = (s: SessionInfo) =>
  [s.browser, s.os].filter(Boolean).join(" on ") || s.device_label || "Unknown device";
// One short line under the name; the details (IP, when it logged in) are in the row's tooltip
const activity = (s: SessionInfo) =>
  s.current ? "This device" : `Active ${formatTimeAgo(new Date(s.last_used_at))}`;
const details = (s: SessionInfo) =>
  [s.ip, `logged in ${new Date(s.created_at).toLocaleString()}`].filter(Boolean).join(" · ");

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

// Logging out one device asks first too (its dialog names it)
const confirmOne = useTemplateRef<HTMLDialogElement>("confirmOne");
const pending = ref<SessionInfo | null>(null);
function askEndSession(s: SessionInfo) {
  pending.value = s;
  confirmOne.value?.showModal();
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

// --- Password: a new one, the master key wrapped again (see `changePassword`) ---
const session = useSessionStore();
const pw = ref({ current: "", next: "", confirm: "" });
// The step it is on, while it works (AuthProgress); null when idle
const pwStep = ref<AuthStep | null>(null);
const pwResult = ref<{ ok: boolean; text: string } | null>(null);

/**
 * Changes the password, after checking the two new ones match. The other devices are logged
 * out by the server, so the sessions are loaded again.
 *
 * @returns {Promise<void>} Resolves once done (the result shows in the form)
 */
async function submitPassword() {
  pwResult.value = null;
  if (pw.value.next !== pw.value.confirm) {
    pwResult.value = { ok: false, text: "The new passwords don't match." };
    return;
  }
  const username = profile.profile?.username;
  if (!username || !session.masterKey) return;
  try {
    const ended = await changePassword(
      username,
      pw.value.current,
      pw.value.next,
      session.masterKey,
      (step) => (pwStep.value = step),
    );
    pw.value = { current: "", next: "", confirm: "" };
    const logged = ended ? ` ${ended} other device(s) were logged out.` : "";
    pwResult.value = { ok: true, text: `Password changed.${logged}` };
    void loadSessions();
  } catch (e) {
    const { message } = e as PasswordChangeError;
    pwResult.value = {
      ok: false,
      text:
        message === "wrong password"
          ? "The current password is wrong."
          : "Couldn't change the password. Check your connection and try again.",
    };
  } finally {
    pwStep.value = null;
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
              <p class="truncate text-soft">@{{ profile.profile.username }}</p>
              <p class="text-sm text-soft">Joined {{ joined }}</p>
            </div>
            <KnotLoader v-else class="text-base-content" />
          </div>
          <div class="stats stats-vertical sm:stats-horizontal mt-2 border border-base-300">
            <div v-for="c in counts" :key="c.label" class="stat">
              <div class="stat-title text-soft">{{ c.label }}</div>
              <div class="stat-value text-2xl">{{ c.value }}</div>
            </div>
          </div>
        </div>
      </section>

      <section class="card card-border bg-base-100">
        <div class="card-body gap-2">
          <div class="flex items-center justify-between gap-2">
            <h2 class="card-title">Sessions</h2>
            <button
              v-if="others.length"
              class="btn btn-ghost btn-sm hover:bg-error hover:text-error-content"
              @click="confirmAll?.showModal()"
            >
              Log out all others
            </button>
          </div>
          <div v-if="error" role="alert" class="alert alert-error text-sm">{{ error }}</div>
          <KnotLoader v-else-if="!sessions" class="text-base-content" />
          <!-- One line under each name; the details are in the tooltip -->
          <ul v-else class="list">
            <li
              v-for="s in ordered"
              :key="s.id"
              class="list-row items-center px-0 py-2"
              :title="details(s)"
              data-session
            >
              <Icon :icon="deviceIcon(s)" class="size-5 opacity-70" />
              <div class="min-w-0">
                <p class="truncate">{{ describe(s) }}</p>
                <p class="truncate text-xs text-soft">{{ activity(s) }}</p>
              </div>
              <button
                v-if="!s.current"
                class="btn btn-ghost btn-sm hover:bg-error hover:text-error-content"
                @click="askEndSession(s)"
              >
                Log out
              </button>
            </li>
          </ul>
        </div>
      </section>

      <section class="card card-border bg-base-100">
        <form class="card-body gap-4" @submit.prevent="submitPassword">
          <div>
            <h2 class="card-title">Password</h2>
            <p class="text-sm text-soft">
              Your knots stay as they are. Your other devices are logged out.
            </p>
          </div>
          <!-- For password managers: the account the new password belongs to -->
          <input
            type="text"
            name="username"
            autocomplete="username"
            :value="profile.profile?.username ?? ''"
            class="hidden"
            readonly
          />
          <fieldset class="fieldset max-w-sm" :disabled="!!pwStep">
            <label class="label text-soft" for="current-password">Current password</label>
            <input
              id="current-password"
              v-model="pw.current"
              type="password"
              autocomplete="current-password"
              class="input w-full"
              required
            />
            <label class="label text-soft mt-2" for="new-password">New password</label>
            <input
              id="new-password"
              v-model="pw.next"
              type="password"
              autocomplete="new-password"
              class="input validator w-full"
              required
              minlength="8"
              pattern="(?=.*\d)(?=.*[a-z]).{8,}"
              title="At least 8 characters, including a number and a lowercase letter"
            />
            <p class="validator-hint hidden text-soft">
              At least 8 characters, including a number and a lowercase letter
            </p>
            <label class="label text-soft mt-2" for="confirm-password">Repeat the new password</label>
            <input
              id="confirm-password"
              v-model="pw.confirm"
              type="password"
              autocomplete="new-password"
              class="input w-full"
              required
            />
          </fieldset>
          <div
            v-if="pwResult"
            role="alert"
            class="alert text-sm"
            :class="pwResult.ok ? 'alert-success' : 'alert-error'"
            data-password-result
          >
            {{ pwResult.text }}
          </div>
          <button type="submit" class="btn self-start" :disabled="!!pwStep || !profile.profile">
            Change password
          </button>
          <AuthProgress :step="pwStep" />
        </form>
      </section>
    </div>

    <dialog ref="confirmOne" class="modal" @close="pending = null">
      <div v-if="pending" class="modal-box">
        <h3 class="text-lg font-bold">Log out {{ describe(pending) }}?</h3>
        <p class="py-4">
          That device can't reach your knots any more, even with what it kept, until your password
          is entered there again.
        </p>
        <div class="modal-action">
          <form method="dialog" class="flex gap-2">
            <button class="btn">Cancel</button>
            <button class="btn btn-error" @click="endSession(pending)">Log out</button>
          </form>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>

    <dialog ref="confirmAll" class="modal">
      <div class="modal-box">
        <h3 class="text-lg font-bold">Log out all other devices?</h3>
        <p class="py-4">
          {{ others.length }} other session(s) will end. Those devices can't reach your knots any
          more, even with what they kept, until your password is entered there again. This device
          stays logged in.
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
