import { onScopeDispose, ref, watch, type Ref } from "vue";

/**
 **************************************************************************************************
 ************************************* Knot Concurrency Lock **************************************
 **************************************************************************************************
 *
 * Knots being edited by different tabs concurrently communicates via a BroadcastChannel, using
 * the channel name "fmk-knot-locks", as well as the Web Locks API to maintain one lock per knot,
 * similar to a mutex. Each lock will get shared across all the tabs that currently have its knot
 * open, and only one of them can acquire the lock at a time. It is freed when the tab closes or
 * crashes.
 *
 * The BroadcastChannel is used by tabs to ask each other to let go of a knot's lock.
 *
 * Here, the tabs can be categorized according to their roles:
 *
 * + The "interested" tab will refer to the tab which wants to have edit access to a knot.
 *   This tab may not necessarily need to acquire the lock.
 *
 * + The "active" tab will refer to the tab that has current acquisition of the lock.
 *
 * If the Web Locks API is not supported (e.g. when using plain HTTP), we do not use any locking.
 * The knots are left editable, but we still check edit saves by `revision`.
 *
 * For better concurrency, HTTPS is recommended.
 */

/**
 * Channel name to use for the inter-tab communication.
 */
const CHANNEL = "fmk-knot-locks";

/**
 * How long an interested tab will wait for the active tab to save and release its lock.
 *
 * When the user has clicked on "Edit here instead" on the interested tab, it will wait
 * for this duration before taking over.
 *
 * If the active tab does not release the lock, the interested tab will "steal" it.
 */
const RELEASE_WAIT_MS = 1_000;

const lockName = (id: string) => `fmk-knot:${id}`;

/**
 * The knot lock.
 *
 * How locks are acquired and released:
 *
 * 1. Each lock is referenced with an ID, with the form "fmk-knot:<KNOT_ID>"
 * 2. An interested tab will asks for the knot's lock without waiting.
 * 3. If it immediately acquires it, then the interested tab becomes the first active tab
 *    for the knot. This marks `editable` as `true`.
 * 4. If another tab is the active one, then `editable` is `false`, and `state` is
 *    `other`. This does not take over the lock. Just identifies the current tab's role.
 * 5. If the user clicks on "Edit here instead" on an interested tab, it will ask the
 *    active tab to save and release the lock via the `BroadcastChannel`. It will then
 *    wait for `RELEASE_WAIT_MS` time, and then acquire (steal) the lock.
 * 6. If the current tab is the active one, and its being asked to release the lock,
 *    it saves, releases the lock, and becomes "read-only" with `state` set to "taken".
 * 7. If the current active tab does not release the lock itself, but instead the lock is
 *    stolen by the interested tab, the `state` is still set to "taken".
 * 8. If the ID changes for a knot (offline knots, when first saved), the lock associated
 *    with the knot will move with it.
 *
 * @param {Readonly<Ref<string | undefined>>} id The knot's ID (`undefined` for fresh knots)
 * @param {() => Promise<unknown>} beforeRelease Saves the knot, before another tab can acquire
 *                                               the lock
 * @returns {{ editable: Ref<boolean>, state: Ref<"mine" | "other" | "taken">,
 *   takeOver: () => Promise<void> }} Whether this tab may edit, why not, and the way to take over
 */
export function useKnotLock(
  id: Readonly<Ref<string | undefined>>,
  beforeRelease: () => Promise<unknown>,
): {
  editable: Ref<boolean>;
  state: Ref<"mine" | "other" | "taken">;
  takeOver: () => Promise<void>;
} {
  const supported = typeof navigator !== "undefined" && "locks" in navigator;
  /**
   * States:
   * + mine:  current tab is the active tab
   * + other: current tab is the interested tab, and another tab is the active one
   * + taken: current tab was the active tab, but not anymore (another tab is now the active one)
   *
   * Here, `editable` is `true` when current tab is the active one, and `false` when not.
   */
  const state = ref<"mine" | "other" | "taken">("mine");
  const editable = ref(true);

  /* Release the current tab's lock if it was acquired */
  let release: (() => void) | null = null;
  let disposed = false;
  const channel = supported && "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL) : null;

  /**
   * Requests and acquires the lock.
   *
   * @param {string} knotId The knot's ID
   * @param {boolean} steal Whether to acquire the lock even if another tab has it
   * @returns {Promise<boolean>} Whether this tab has it now
   */
  function acquire(knotId: string, steal: boolean): Promise<boolean> {
    return new Promise<boolean>((resolved) => {
      navigator.locks
        .request(lockName(knotId), steal ? { steal: true } : { ifAvailable: true }, (lock) => {
          if (!lock || disposed) return resolved(false);
          resolved(true);
          return new Promise<void>((done) => (release = done));
        })
        .catch(() => {
          /* Stolen by another tab (AbortError) */
          release = null;
          if (!disposed) setLost("taken");
        });
    });
  }

  const setLost = (why: "other" | "taken") => {
    state.value = why;
    editable.value = false;
  };
  const setMine = () => {
    state.value = "mine";
    editable.value = true;
  };

  function letGo() {
    release?.();
    release = null;
  }

  if (supported)
    watch(
      id,
      async (knotId, before) => {
        if (!knotId || knotId === before) return;
        letGo();
        if (await acquire(knotId, false)) setMine();
        else setLost("other");
      },
      { immediate: true },
    );

  /* Another tab has requested this knot's lock, so we save, release, and inform */
  channel?.addEventListener("message", async (e: MessageEvent) => {
    if (e.data?.type !== "release" || e.data.id !== id.value || !release) return;
    await beforeRelease();
    letGo();
    setLost("taken");
    channel.postMessage({ type: "released", id: e.data.id });
  });

  /**
   * Takes over a lock from an active tab.
   *
   * The other tab is supposed to save and release the lock first.
   * But even if it does not, the current (interested) tab will acquire it anyway.
   *
   * @returns {Promise<void>} Resolves once this tab has acquired the lock
   */
  async function takeOver(): Promise<void> {
    const knotId = id.value;
    if (!supported || !knotId) return;
    await new Promise<void>((done) => {
      const timer = setTimeout(finish, RELEASE_WAIT_MS);
      function onMessage(e: MessageEvent) {
        if (e.data?.type === "released" && e.data.id === knotId) finish();
      }
      function finish() {
        clearTimeout(timer);
        channel?.removeEventListener("message", onMessage);
        done();
      }
      channel?.addEventListener("message", onMessage);
      channel?.postMessage({ type: "release", id: knotId });
    });
    if (await acquire(knotId, true)) setMine();
  }

  onScopeDispose(() => {
    disposed = true;
    letGo();
    channel?.close();
  });

  return { editable, state, takeOver };
}
