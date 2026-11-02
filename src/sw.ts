/// <reference lib="webworker" />
import { putShare } from "@/lib/shareInbox";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

/**
 * The service worker built by vite-plugin-pwa in `injectManifest` mode:
 * the plugin puts the list of the app's files in `self.__WB_MANIFEST`.
 * Note: Only on prod.
 *
 * 1. The app's own files are cached at install, so the app starts offline.
 *    Every page fetches `index.html` from the cache.
 *    Note: API data is NOT cached this way.
 *    The app should keep only what it needs on the device, in encrypted form.
 *
 * 2. If a new version is available, it will wait until the app asks it to take over.
 *
 * 3. The share menu: Logic behind the `POST /share` (`share_target` in the manifest) is here.
 */
declare const self: ServiceWorkerGlobalScope;

/**
 * Takes a share from another app.
 * 1. Keeps its parts on the device (`putShare`)
 * 2. Sends the app to `/share`, where the user picks Edit or Quick save.
 * 3. For files, its a little different: Only images are kept from the files.
 *
 * @param {Request} request The `POST /share` request (multipart form)
 * @returns {Promise<Response>} A redirect (303) to `/share`
 */
async function receiveShare(request: Request): Promise<Response> {
  const form = await request.formData();
  const field = (name: string) => String(form.get(name) ?? "");
  const files = form
    .getAll("images")
    .filter((f): f is File => f instanceof File && f.type.startsWith("image/"));
  await putShare({ title: field("title"), text: field("text"), url: field("url"), files });
  return Response.redirect("/share", 303);
}

// Before Workbox's routes, only answers GET requests
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === "POST" && url.origin === location.origin && url.pathname === "/share")
    e.respondWith(receiveShare(e.request));
});

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html")));

// Update toast: Reload using `updateServiceWorker`
self.addEventListener("message", (e) => {
  if (e.data?.type === "SKIP_WAITING") void self.skipWaiting();
});
