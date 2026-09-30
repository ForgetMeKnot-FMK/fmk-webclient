<script setup lang="ts">
const login = async (e: SubmitEvent) => {
  e.preventDefault();

  const loginForm = e.target as HTMLFormElement;

  const username = loginForm["username"].value as string;
  const password = loginForm["password"].value as string;

  // TODO: call the FMK's auth login function
  const session = await window.FMK.auth.login(username, password);
  console.log(session);
};
</script>
<template>
  <main class="hero min-h-screen bg-base-200">
    <div class="hero-content">
      <form class="login-form" id="login_form" @submit="login">
        <fieldset class="fieldset bg-base-100 border-base-300 rounded-box w-xs border p-4">
          <legend class="fieldset-legend">Login</legend>

          <label class="input validator">
            <svg class="h-[1em] opacity-50" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
              <g
                stroke-linejoin="round"
                stroke-linecap="round"
                stroke-width="2.5"
                fill="none"
                stroke="currentColor"
              >
                <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path>
                <circle cx="12" cy="7" r="4"></circle>
              </g>
            </svg>
            <input
              type="text"
              required
              placeholder="Username"
              name="username"
              pattern="[A-Za-z][A-Za-z0-9\-]*"
              minlength="3"
              maxlength="12"
              title="Only letters, numbers or dash"
            />
          </label>
          <p class="validator-hint hidden">
            Must be 3 to 12 characters
            <br />containing only letters, numbers or dash
          </p>

          <label class="input validator">
            <svg class="h-[1em] opacity-50" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
              <g
                stroke-linejoin="round"
                stroke-linecap="round"
                stroke-width="2.5"
                fill="none"
                stroke="currentColor"
              >
                <path
                  d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"
                ></path>
                <circle cx="16.5" cy="7.5" r=".5" fill="currentColor"></circle>
              </g>
            </svg>
            <input
              type="password"
              required
              name="password"
              placeholder="Password"
              minlength="8"
              pattern="(?=.*\d)(?=.*[a-z])(?=.*[A-Z]).{8,}"
              title="Must be more than 8 characters, including number, lowercase letter, uppercase letter"
            />
          </label>
          <p class="validator-hint hidden">
            Must be more than 8 characters, including
            <br />At least one number <br />At least one lowercase letter <br />At least one
            uppercase letter
          </p>

          <input id="login_submit" type="submit" value="Login" class="btn btn-neutral mt-4" />
          <pre id="login_form_output" class="form-response-output"></pre>
        </fieldset>
      </form>
    </div>
  </main>
</template>
