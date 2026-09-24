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
  <main>
    <form class="login-form" id="login_form" @submit="login">
      <h1>Login</h1>
      <input type="text" name="username" id="login_username" placeholder="Username" />
      <input type="password" name="password" id="login_password" placeholder="Password" />
      <input id="login_submit" type="submit" value="Login" />
      <pre id="login_form_output" class="form-response-output"></pre>
    </form>
  </main>
</template>
