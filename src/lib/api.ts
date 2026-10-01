import { useSessionStore } from "@/stores/session";

export const KNOT_URL = `${import.meta.env.VITE_API_BASE_URL}/api/v1/knot`;

// Authenticated GET returning parsed JSON
export async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: useSessionStore().authHeaders });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

// Authenticated JSON PUT
export async function apiPut(url: string, payload: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...useSessionStore().authHeaders },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

// Authenticated DELETE
export async function apiDelete(url: string): Promise<void> {
  const res = await fetch(url, { method: "DELETE", headers: useSessionStore().authHeaders });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
