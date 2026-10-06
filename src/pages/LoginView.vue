<script setup lang="ts">
import AuthProgress from "@/components/AuthProgress.vue";
import { clearAccountData } from "@/lib/account";
import { login as fmkLogin, type AuthStep } from "@/lib/FMK/api";
import { useOutboxStore } from "@/stores/outbox";
import { useSessionStore } from "@/stores/session";
import type { LoginError } from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";

const session = useSessionStore();
const route = useRoute();
const router = useRouter();
// Already logged in: nothing to do here
if (session.isLoggedIn) router.push((route.query.redirect as string) ?? "/knots");

// Filled in when coming from a new registration (?username=)
const username = ref(typeof route.query.username === "string" ? route.query.username : "");
const password = ref("");
// Off by default: the key and the session then end with the browser (see the session store)
const remember = ref(false);

// The step login is on, while it runs (AuthProgress); null when idle
const step = ref<AuthStep | null>(null);

// Why the last attempt failed; null when it didn't
const error = ref<LoginError["message"] | null>(null);

async function login() {
  error.value = null;
  try {
    const fmkSession = await fmkLogin(
      username.value,
      password.value,
      (s) => (step.value = s),
      remember.value,
    );
    // A key left from an expired session: the same user keeps their data and waiting changes,
    // anyone else starts clean (each user has their own master key)
    const previous = session.masterKey;
    const sameUser = !!previous && sodium.memcmp(previous, fmkSession.master_key);
    if (previous && !sameUser) await clearAccountData();
    session.setMasterKey(fmkSession.master_key, remember.value);
    session.setSession(fmkSession.session_id, remember.value);
    if (sameUser) void useOutboxStore().flush();
    router.push((route.query.redirect as string) ?? "/knots");
  } catch (e) {
    const { message } = e as LoginError;
    const refused = message === "user not found" || message === "wrong credentials";
    if (!refused) console.error("[login]", e);
    error.value = refused ? message : "no connection";
  } finally {
    step.value = null;
  }
}
</script>

<template>
  <div class="hero h-full">
    <div class="card card-border bg-base-100 w-full max-w-sm">
      <form class="card-body gap-4" @submit.prevent="login">
        <h2 class="card-title">Login</h2>
        <div v-if="route.query.expired" role="alert" class="alert alert-warning alert-soft">
          Your session ended. Log in again to keep going. Changes not saved yet will be sent then.
        </div>
        <fieldset class="fieldset" :disabled="!!step">
          <label class="label" for="username">Username</label>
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
          <label class="label" for="password">Password</label>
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
            At least 8 characters, including a number, a lowercase and an uppercase letter
          </p>
          <label class="label mt-2">
            <input v-model="remember" type="checkbox" class="checkbox checkbox-sm" />
            Remember me
          </label>
        </fieldset>
        <!-- One message for both: it shouldn't tell which usernames exist -->
        <div v-if="error" role="alert" class="alert alert-error alert-soft text-sm">
          {{
            error === "no connection"
              ? "Couldn't log in. Check your connection and try again."
              : "Wrong username or password."
          }}
        </div>
        <button type="submit" class="btn" :disabled="!!step">Login</button>
        <AuthProgress :step="step" />
      </form>
    </div>
  </div>
</template>
