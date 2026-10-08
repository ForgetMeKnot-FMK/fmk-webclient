<script setup lang="ts">
import AuthProgress from "@/components/AuthProgress.vue";
import { Icon } from "@iconify/vue/offline";
import { register as fmkRegister, type AuthStep } from "@/lib/FMK/api";
import { ref } from "vue";

const name = ref("");
const username = ref("");
const password = ref("");

// The step registration is on, while it runs (AuthProgress); null when idle
const step = ref<AuthStep | null>(null);
// The outcome of the last try: the form gives way to a welcome when it worked
const created = ref(false);
const failed = ref(false);

async function register() {
  failed.value = false;
  try {
    created.value = await fmkRegister(
      name.value,
      username.value,
      password.value,
      (s) => (step.value = s),
    );
    failed.value = !created.value;
  } finally {
    step.value = null;
  }
}
</script>

<template>
  <div class="hero h-full">
    <div class="card card-border bg-base-100 w-full max-w-sm">
      <!-- Registered: a welcome, and the way to log in (with the username filled in) -->
      <div v-if="created" class="card-body items-center text-center gap-4" data-registered>
        <span class="rounded-full bg-success p-3 text-success-content">
          <Icon icon="lucide:check" class="size-8" />
        </span>
        <h2 class="card-title">Your account is ready</h2>
        <p class="text-soft">Welcome, {{ name }}. Log in to tie your first knot.</p>
        <RouterLink :to="{ path: '/login', query: { username } }" class="btn btn-primary w-full">
          Log in
        </RouterLink>
      </div>
      <form v-else class="card-body gap-4" @submit.prevent="register">
        <h2 class="card-title">Register</h2>
        <fieldset class="fieldset" :disabled="!!step">
          <label class="label text-soft" for="name">Name</label>
          <input
            id="name"
            v-model="name"
            name="name"
            type="text"
            class="input validator w-full"
            placeholder="Name"
            required
            minlength="2"
            maxlength="50"
          />
          <p class="validator-hint hidden">Must be 2 to 50 characters</p>
          <label class="label text-soft" for="username">Username</label>
          <input
            id="username"
            v-model="username"
            name="username"
            type="text"
            class="input validator w-full"
            placeholder="Username"
            required
            minlength="3"
            maxlength="12"
            pattern="[A-Za-z][A-Za-z0-9\-]*"
            title="Only letters, numbers or dash"
          />
          <p class="validator-hint hidden">
            Must be 3 to 12 characters, starting with a letter, containing only letters, numbers or
            dash
          </p>
          <label class="label text-soft" for="password">Password</label>
          <input
            id="password"
            v-model="password"
            name="password"
            type="password"
            class="input validator w-full"
            placeholder="Password"
            required
            minlength="8"
            pattern="(?=.*\d)(?=.*[a-z]).{8,}"
            title="At least 8 characters, including a number and a lowercase letter"
          />
          <p class="validator-hint hidden">
            At least 8 characters, including a number and a lowercase letter
          </p>
        </fieldset>
        <div v-if="failed" role="alert" class="alert alert-error text-sm">
          Couldn't create the account. The username may be taken.
        </div>
        <button type="submit" class="btn" :disabled="!!step">Register</button>
        <AuthProgress :step="step" />
      </form>
    </div>
  </div>
</template>
