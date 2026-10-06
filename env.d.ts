/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  // How many opened knots stay decrypted in memory (default 20)
  readonly VITE_OPENED_KNOTS_CACHE_SIZE?: string;
}
