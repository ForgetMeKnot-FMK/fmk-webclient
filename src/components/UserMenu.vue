<script setup lang="ts">
import { logOut } from "@/lib/account";
import { useOutboxStore } from "@/stores/outbox";
import { useProfileStore } from "@/stores/profile";
import { Icon } from "@iconify/vue/offline";
import { onMounted, useTemplateRef } from "vue";
import { useRouter } from "vue-router";

// The app bar's links: on phones they are in this menu (the bar has no room for them)
defineProps<{ links: { to: string; label: string }[] }>();

const profile = useProfileStore();
onMounted(() => profile.load());

// Close the menu (a focus-based dropdown) after picking an entry
const closeMenu = () => (document.activeElement as HTMLElement | null)?.blur();

// Changes still waiting to be sent are lost on logout (they must not go out under another
// account): the confirmation says so
const outbox = useOutboxStore();
const confirm = useTemplateRef<HTMLDialogElement>("confirm");
const router = useRouter();
async function confirmLogout() {
  await logOut();
  router.push("/login");
}
</script>

<template>
  <div class="dropdown dropdown-end">
    <div
      tabindex="0"
      role="button"
      class="btn btn-ghost btn-circle avatar avatar-placeholder"
      title="Account"
    >
      <div class="bg-neutral text-neutral-content w-8 rounded-full">
        <!-- An icon until the profile loads -->
        <span v-if="profile.initials" class="text-xs">{{ profile.initials }}</span>
        <Icon v-else icon="lucide:user" />
      </div>
    </div>
    <ul tabindex="0" class="menu dropdown-content bg-base-100 rounded-box z-30 w-52 p-2 shadow-md">
      <li v-if="profile.profile" class="menu-title text-soft truncate">{{ profile.profile.name }}</li>
      <li v-for="l in links" :key="l.to" class="sm:hidden">
        <RouterLink :to="l.to" exact-active-class="menu-active" @click="closeMenu">
          {{ l.label }}
        </RouterLink>
      </li>
      <li>
        <RouterLink to="/settings" @click="closeMenu"><Icon icon="lucide:settings" />Settings</RouterLink>
      </li>
      <li>
        <button class="hover:bg-error hover:text-error-content" @click="closeMenu(), confirm?.showModal()">
          <Icon icon="lucide:log-out" />Logout
        </button>
      </li>
    </ul>

    <dialog ref="confirm" class="modal">
      <div class="modal-box">
        <h3 class="text-lg font-bold">Log out?</h3>
        <p class="py-4">You'll need your password to log in again on this device.</p>
        <div v-if="outbox.count" role="alert" class="alert alert-warning">
          {{ outbox.count }} change(s) haven't reached the server yet. They will be lost.
        </div>
        <div class="modal-action">
          <form method="dialog" class="flex gap-2">
            <button class="btn">Cancel</button>
            <button class="btn btn-error" @click="confirmLogout">Logout</button>
          </form>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>
  </div>
</template>
