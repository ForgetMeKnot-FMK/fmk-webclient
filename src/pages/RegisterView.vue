<script setup lang="ts">
import { ref } from "vue";

const name = ref("");
const username = ref("");
const password = ref("");

async function register() {
  await window.FMK.auth.register(name.value, username.value, password.value);
}
</script>

<template>
  <div class="hero h-full">
    <div class="card card-border bg-base-100 w-full max-w-sm">
      <form class="card-body gap-4" @submit.prevent="register">
        <h2 class="card-title">Register</h2>
        <fieldset class="fieldset">
          <label class="label" for="name">Name</label>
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
            At least 8 characters, including a number and a lowercase letter
          </p>
        </fieldset>
        <button type="submit" class="btn">Register</button>
      </form>
    </div>
  </div>
</template>
