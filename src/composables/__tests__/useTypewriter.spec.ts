// @vitest-environment happy-dom
import { useTypewriter } from "@/composables/useTypewriter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";

// Reduced motion on or off, for window.matchMedia
const motion = (reduced: boolean) =>
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) => ({ matches: reduced && query.includes("reduce") }) as MediaQueryList,
  );

// Runs useTypewriter in its own scope, as a component would
function typewriter(initial: string) {
  const source = ref(initial);
  const scope = effectScope();
  const line = scope.run(() => useTypewriter(() => source.value))!;
  return { source, line, stop: () => scope.stop() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useTypewriter", () => {
  it("starts with the text, not typing", () => {
    motion(false);
    const { line } = typewriter("Hello");
    expect([line.before.value, line.after.value, line.typing.value]).toEqual(["Hello", "", false]);
  });

  it("backspaces only the part that differs, then types the new part", async () => {
    motion(false);
    const { source, line } = typewriter("Groceries");
    source.value = "Grocery list";
    await nextTick();
    // The shared start stays; "ies" is still there, about to be backspaced
    expect(line.typing.value).toBe(true);
    expect(line.before.value).toBe("Groceries");
    const seen = new Set<string>();
    while (line.typing.value) {
      await vi.advanceTimersByTimeAsync(10);
      seen.add(line.before.value);
    }
    expect(seen).toContain("Grocer"); // "ies" removed before typing
    expect(line.before.value).toBe("Grocery list");
  });

  it("keeps the shared end after the caret while typing", async () => {
    motion(false);
    const { source, line } = typewriter("my old note");
    source.value = "my new note";
    await nextTick();
    expect(line.after.value).toBe(" note");
    await vi.runAllTimersAsync();
    expect([line.before.value, line.after.value]).toEqual(["my new note", ""]);
  });

  it("takes at most about 0.7 s per phase, however long the text", async () => {
    motion(false);
    const { source, line } = typewriter("");
    source.value = "x".repeat(500);
    await nextTick();
    await vi.advanceTimersByTimeAsync(800);
    expect(line.typing.value).toBe(false);
  });

  it("a newer change stops the running one", async () => {
    motion(false);
    const { source, line } = typewriter("a");
    source.value = "first change";
    await nextTick();
    await vi.advanceTimersByTimeAsync(50);
    source.value = "second";
    await nextTick();
    await vi.runAllTimersAsync();
    expect(line.before.value).toBe("second");
  });

  it("shows the new text at once with reduced motion", async () => {
    motion(true);
    const { source, line } = typewriter("old");
    source.value = "new";
    await nextTick();
    expect([line.before.value, line.typing.value]).toEqual(["new", false]);
  });
});
