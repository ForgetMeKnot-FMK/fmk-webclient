import { useSessionStore } from "@/stores/session";
import type { FMKSession, LoginError } from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";
import {
  b64dec,
  b64enc,
  generateAuthHash,
  generateMasterSecret,
  generateUserEncryptionData,
} from "./crypto";

const API_URL: string = `${import.meta.env.VITE_API_BASE_URL}/api/v1`;
const KNOT_URL: string = `${API_URL}/knot`;

/**
 * Requests
 */

// Unauthenticated JSON POST (registration and login)
const apiRequest = (endpoint: string, payload: object) => {
  return fetch(`${API_URL}${endpoint}`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
};

// Authenticated GET returning parsed JSON
const apiGet = async <T>(url: string): Promise<T> => {
  const res = await fetch(url, { headers: useSessionStore().authHeaders });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
};

// Authenticated JSON PUT
const apiPut = async (url: string, payload: unknown): Promise<void> => {
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...useSessionStore().authHeaders },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
};

// Authenticated DELETE
const apiDelete = async (url: string): Promise<void> => {
  const res = await fetch(url, { method: "DELETE", headers: useSessionStore().authHeaders });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
};

/**
 * Auth
 */

const register = async (name: string, username: string, password: string) => {
  const userEncryptionData = generateUserEncryptionData(password);
  const userData = {
    name,
    username,
    ...userEncryptionData,
  };

  const rawRegResponse = await apiRequest("/register", userData);

  if (!rawRegResponse || rawRegResponse.status != 201) {
    console.error("[reg]", "registration failed");
    return;
  }

  const _regResponse = await rawRegResponse.json();

  // TODO: Question - Should we do sth with regResponse?

  console.log("[reg]", "registration successful");
};

const login = async (username: string, password: string) => {
  const formDataObject = {
    username,
  };

  const rawPreloginResponse = await apiRequest("/prelogin", formDataObject);

  if (!rawPreloginResponse || rawPreloginResponse.status != 200) {
    console.error("[login][error]", "user not found");
    return Promise.reject({
      message: "user not found",
    } as LoginError);
  }

  const preLoginResponse = await rawPreloginResponse.json();

  console.log("[login]", "prelogin complete, procedding with next step");

  const masterSecret = generateMasterSecret(
    password,
    b64dec(preLoginResponse.kdf_salt),
    preLoginResponse.kdf_iterations,
    preLoginResponse.kdf_mem_kib,
    preLoginResponse.kdf_algo,
  );

  const authHash = generateAuthHash(masterSecret);

  const authHashEncoded = b64enc(authHash);

  console.log("[login]", "hash computed, attempting login");

  const loginData = {
    username,
    authHash: authHashEncoded,
  };

  const rawLoginResponse = await apiRequest("/login", loginData);

  if (!rawLoginResponse || rawLoginResponse.status != 200) {
    console.error("[login]", "wrong credentials");
    return Promise.reject({
      message: "wrong credentials",
    } as LoginError);
  }

  const loginResponse = await rawLoginResponse.json();

  // TODO: Process successful login (do sth with loginResponse)

  console.log("[login]", "login successful");
  console.log("[login]", JSON.stringify(loginResponse, null, 2));
  console.log("[login]", "Unsealing session ID...");

  // Decrypt the private key
  const stretchedKEKLength = 32;
  const stretchedKEK = sodium.crypto_kdf_derive_from_key(
    stretchedKEKLength,
    1,
    "fmk_encr",
    masterSecret,
  );
  const priv_key_x25519 = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    b64dec(loginResponse.encrypted_priv_key),
    null,
    b64dec(loginResponse.encrypted_priv_key_iv),
    stretchedKEK,
  );

  const master_key = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    b64dec(loginResponse.encrypted_master_key),
    null,
    b64dec(loginResponse.encrypted_master_key_iv),
    stretchedKEK,
  );

  const unsealed_session_id: Uint8Array = sodium.crypto_box_seal_open(
    b64dec(loginResponse.sealed_session_id),
    b64dec(loginResponse.pub_key_x25519),
    priv_key_x25519,
  );

  return Promise.resolve({
    session_id: unsealed_session_id,
    master_key,
  } as FMKSession);
};

export { API_URL, apiDelete, apiGet, apiPut, apiRequest, KNOT_URL, login, register };
