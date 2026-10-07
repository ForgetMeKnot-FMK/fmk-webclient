import { onScopeDispose, ref, watch, type Ref } from "vue";

// Tabs ask each other to let go of a knot over this channel (same origin only)
const CHANNEL = "fmk-knot-locks";
// How long "Edit here instead" waits for the other tab to save and let go, before taking over
const RELEASE_WAIT_MS = 1_000;

const lockName = (id: string) => `fmk-knot:${id}`;

/**
 * One tab edits a knot at a time (the browser's Web Locks API: one lock per
 * knot, shared by every tab, freed when a tab closes or crashes).
 *
 * 1. With an id, ask for the knot's lock, without waiting. Got it: `editable`
 *    stays true. Another tab has it: `editable` is false, `state` is "other".
 * 2. `takeOver()` ("Edit here instead"): ask the other tab to save and let go
 *    (`BroadcastChannel`), wait for it (or a second, for a tab that hangs),
 *    then take the lock (`steal`).
 * 3. Asked to let go: save (`beforeRelease`), let go, and become read-only
 *    with `state` "taken". Losing the lock to a `steal` does the same.
 * 4. The id can change (a new knot's first save, a knot made offline getting
 *    its server id): the lock moves with it.
 *
 * Where Web Locks don't exist (pages on plain HTTP), nothing is locked: the
 * knot stays editable, and saves are still checked by revision.
 *
 * Example: a knot is open in tab A. Opening it in tab B shows it read-only.
 * "Edit here instead" in B makes A save, and A becomes read-only.
 *
 * @param {Readonly<Ref<string | undefined>>} id The knot's id (undefined for a new knot)
 * @param {() => Promise<unknown>} beforeRelease Saves the knot, before another tab takes it
 * @returns {{ editable: Ref<boolean>, state: Ref<"mine" | "other" | "taken">,
 *   takeOver: () => Promise<void> }} Whether this tab may edit, why not, and the way to take over
 */
export function useKnotLock(
  id: Readonly<Ref<string | undefined>>,
  beforeRelease: () => Promise<unknown>,
) {
  const supported = typeof navigator !== "undefined" && "locks" in navigator;
  // mine: this tab edits; other: another tab had it first; taken: another tab took it from here
  const state = ref<"mine" | "other" | "taken">("mine");
  const editable = ref(true);
  // Lets go of the lock this tab holds (resolves the promise the lock callback waits on)
  let release: (() => void) | null = null;
  let disposed = false;
  const channel = supported && "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL) : null;

  /**
   * Asks for the lock, and holds it until `release`.
   *
   * @param {string} knotId The knot's id
   * @param {boolean} steal Take it even if another tab has it
   * @returns {Promise<boolean>} Whether this tab has it now
   */
  function acquire(knotId: string, steal: boolean) {
    return new Promise<boolean>((resolved) => {
      navigator.locks
        .request(lockName(knotId), steal ? { steal: true } : { ifAvailable: true }, (lock) => {
          if (!lock || disposed) return resolved(false);
          resolved(true);
          return new Promise<void>((done) => (release = done));
        })
        .catch(() => {
          // Stolen by another tab (AbortError): it edits now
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

  // Another tab asks for this knot: save, let go, and say so
  channel?.addEventListener("message", async (e: MessageEvent) => {
    if (e.data?.type !== "release" || e.data.id !== id.value || !release) return;
    await beforeRelease();
    letGo();
    setLost("taken");
    channel.postMessage({ type: "released", id: e.data.id });
  });

  /**
   * "Edit here instead": the other tab saves and lets go, then this tab takes
   * the knot.
   *
   * @returns {Promise<void>} Resolves once this tab has the lock
   */
  async function takeOver() {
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
