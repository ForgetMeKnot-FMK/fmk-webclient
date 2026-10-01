import { useSessionStore } from "@/stores/session";

export const KNOT_URL = "http://localhost:8000/api/v1/knot";

// Authenticated GET returning parsed JSON
export async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: useSessionStore().authHeaders });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}
