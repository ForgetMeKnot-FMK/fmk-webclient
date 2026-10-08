/// <reference lib="webworker" />
import { putShare } from "@/lib/shareInbox";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

/**
 * The service worker (see docs/plans/pwa.md), built by vite-plugin-pwa in `injectManifest` mode:
 * the plugin puts the list of the app's files in `self.__WB_MANIFEST`. Production only (it is
 * off in the dev server).
 *
 * 1. The app's own files are cached at install, so the app starts offline. Every page address
 *    gets `index.html` from the cache. Nothing from the API is cached: the app keeps what it
 *    needs on the device already, still encrypted.
 * 2. A new version waits until the app asks it to take over (the update toast's Reload).
 * 3. The share menu: `POST /share` (the manifest's `share_target`) is answered here.
 */
declare const self: ServiceWorkerGlobalScope;

/**
 * Takes a share from another app: keeps its parts on the device (`putShare`), then sends the
 * app to `/share`, where the user picks Edit or Quick save. Only images are kept from the
 * files (the manifest asks for images only).
 *
 * @param {Request} request The `POST /share` request (multipart form)
 * @returns {Promise<Response>} A redirect (303) to `/share`
 */
async function receiveShare(request: Request) {
  const form = await request.formData();
  const field = (name: string) => String(form.get(name) ?? "");
  const files = form
    .getAll("images")
    .filter((f): f is File => f instanceof File && f.type.startsWith("image/"));
  await putShare({ title: field("title"), text: field("text"), url: field("url"), files });
  return Response.redirect("/share", 303);
}

// Before Workbox's routes, which only answer GET requests
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === "POST" && url.origin === location.origin && url.pathname === "/share")
    e.respondWith(receiveShare(e.request));
});

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html")));

// The update toast's Reload (useRegisterSW's updateServiceWorker)
self.addEventListener("message", (e) => {
  if (e.data?.type === "SKIP_WAITING") void self.skipWaiting();
});
