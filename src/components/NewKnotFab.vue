<script setup lang="ts">
import { useNewKnotStore } from "@/stores/newKnot";
import { Icon } from "@iconify/vue/offline";
import { onKeyStroke } from "@vueuse/core";
import { ref } from "vue";
import { useRouter } from "vue-router";

// Phones only: a floating "new knot" button, like Google Keep's. The + turns into an ×,
// the screen dims, and the knot types pop up above it, nearest first. Image is a file picker
// (the camera or the gallery): the editor opens with the picked images
const items = [
  { label: "Image", icon: "lucide:image", to: null },
  { label: "Checklist", icon: "lucide:list-checks", to: "/editor?type=checklist" },
  { label: "Text", icon: "lucide:type", to: "/editor" },
];
const newKnot = useNewKnotStore();

const open = ref(false);
const router = useRouter();
onKeyStroke("Escape", () => (open.value = false));

function pick(to: string) {
  open.value = false;
  router.push(to);
}

function picked(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  open.value = false;
  if (!files.length) return;
  newKnot.images = files;
  void router.push("/editor?type=image");
}
</script>

<template>
  <div class="sm:hidden">
    <!-- Scrim: dims everything behind the menu; tapping it closes the menu -->
    <div
      class="fixed inset-0 z-30 bg-base-content/20 transition-opacity duration-200"
      :class="open ? 'opacity-100' : 'pointer-events-none opacity-0'"
      @click="open = false"
    ></div>
    <div class="fixed right-5 bottom-5 z-30 flex flex-col items-end gap-3">
      <ul class="flex flex-col items-end gap-3" :inert="!open" :aria-hidden="!open">
        <!-- Staggered: the item nearest the button appears first -->
        <li
          v-for="(item, i) in items"
          :key="item.label"
          class="origin-bottom-right transition duration-200 ease-out"
          :class="open ? 'opacity-100' : 'pointer-events-none translate-y-3 scale-90 opacity-0'"
          :style="{ transitionDelay: open ? `${(items.length - 1 - i) * 40}ms` : '0ms' }"
        >
          <button
            v-if="item.to"
            class="btn h-12 gap-3 rounded-full border-0 bg-base-200 pr-5 pl-4 shadow-md"
            @click="pick(item.to)"
          >
            <Icon :icon="item.icon" class="text-lg" />
            {{ item.label }}
          </button>
          <label v-else class="btn h-12 gap-3 rounded-full border-0 bg-base-200 pr-5 pl-4 shadow-md">
            <Icon :icon="item.icon" class="text-lg" />
            {{ item.label }}
            <input type="file" accept="image/*" multiple class="hidden" data-new-image @change="picked" />
          </label>
        </li>
      </ul>
      <button
        class="btn btn-primary size-14 rounded-2xl p-0 shadow-lg"
        :title="open ? 'Close menu' : 'New knot'"
        :aria-expanded="open"
        @click="open = !open"
      >
        <Icon
          icon="lucide:plus"
          class="text-2xl transition-transform duration-200"
          :class="{ 'rotate-45': open }"
        />
      </button>
    </div>
  </div>
</template>
