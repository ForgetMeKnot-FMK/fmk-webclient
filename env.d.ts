/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/vue" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  // The DaisyUI theme used until the user picks one (also used in: index.html's data-theme)
  readonly VITE_DEFAULT_THEME: string;
  // How many opened knots stay decrypted in memory (default 20)
  readonly VITE_OPENED_KNOTS_CACHE_SIZE?: string;
}
