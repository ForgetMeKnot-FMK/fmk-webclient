<script setup lang="ts">
import { usePasteKnot } from "@/composables/usePasteKnot";
import { useNewKnotStore } from "@/stores/newKnot";
import { Icon } from "@iconify/vue/offline";
import { useRouter } from "vue-router";

// Desktop's "New knot": a menu of knot types (see docs/plans/knot-types.md). Image is a file
// picker: the editor opens with the picked images. Paste makes a knot of the clipboard (see
// usePasteKnot)
const router = useRouter();
const newKnot = useNewKnotStore();
const close = () => (document.activeElement as HTMLElement | null)?.blur();
const { paste } = usePasteKnot();
function pasted() {
  close();
  void paste();
}

function picked(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  close();
  if (!files.length) return;
  newKnot.images = files;
  void router.push("/editor?type=image");
}
</script>

<template>
  <div class="dropdown dropdown-end shrink-0">
    <div tabindex="0" role="button" class="btn btn-sm" data-new-knot-menu>
      New knot <Icon icon="lucide:chevron-down" />
    </div>
    <ul tabindex="0" class="menu dropdown-content z-30 mt-1 w-44 rounded-box bg-base-100 p-2 shadow-md">
      <li>
        <RouterLink to="/editor" @click="close"><Icon icon="lucide:type" /> Text</RouterLink>
      </li>
      <li>
        <RouterLink to="/editor?type=checklist" @click="close">
          <Icon icon="lucide:list-checks" /> Checklist
        </RouterLink>
      </li>
      <li>
        <label>
          <Icon icon="lucide:image" /> Image
          <input type="file" accept="image/*" multiple class="hidden" data-new-image @change="picked" />
        </label>
      </li>
      <li>
        <button @click="pasted"><Icon icon="lucide:clipboard-paste" /> Paste as knot</button>
      </li>
    </ul>
  </div>
</template>
