<script setup lang="ts">
import KnotLoader from "@/components/KnotLoader.vue";
import { DEFAULT_META } from "@/lib/FMK/crypto";
import { ImageError } from "@/lib/images";
import { addImage, blobIdsOf, makeCover } from "@/lib/knotImages";
import { clearShare, peekShare, shareMarkdown, type Share } from "@/lib/shareInbox";
import { useKnotsStore } from "@/stores/knots";
import { useNewKnotStore } from "@/stores/newKnot";
import { useToastsStore } from "@/stores/toasts";
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";

/* Share from another app (PWA) */

const router = useRouter();
const knots = useKnotsStore();
const toasts = useToastsStore();
const share = ref<Share | null>(null);
const loading = ref(true);
const saving = ref(false);

onMounted(async () => {
  share.value = await peekShare();
  loading.value = false;
});

/* Start a new editor with the shared content */
async function edit() {
  if (!share.value) return;
  useNewKnotStore().shared = { markdown: shareMarkdown(share.value), files: share.value.files };
  await clearShare();
  await router.replace("/editor?type=shared");
}

/**
 * Quick save (save without opening the editor).
 *
 * Steps:
 * 1. Add each image from the share if they are available
 * 2. Add the text content from the share.
 * 3. Create the knot (`knots.createKnot`)
 * 4. Forget the share, and go back to the index.
 *
 * @returns {Promise<void>} Resolves once saved and on the index
 */
async function quickSave() {
  if (!share.value) return;
  saving.value = true;
  try {
    const images: string[] = [];
    for (const file of share.value.files) {
      try {
        images.push(`![](${await addImage(file, blobIdsOf(images.join("\n")), [])})`);
      } catch (e) {
        toasts.error(e instanceof ImageError ? e.message : "Couldn't add the image.");
      }
    }
    const markdown = [...images, shareMarkdown(share.value)].filter(Boolean).join("\n\n");
    const ids = blobIdsOf(markdown);
    const cover = ids[0] ? await makeCover(ids[0], ids).catch(() => null) : null;
    await knots.createKnot(markdown, { ...DEFAULT_META, order: Date.now() }, cover);
    await clearShare();
    toasts.info("Tied to your knots.");
    await router.replace("/knots");
  } catch {
    toasts.error("Couldn't save the knot.");
  } finally {
    saving.value = false;
  }
}

async function discard() {
  await clearShare();
  await router.replace("/knots");
}
</script>

<template>
  <div class="hero h-full">
    <div class="card card-border bg-base-100 w-full max-w-sm" data-share>
      <div class="card-body gap-4">
        <h2 class="card-title">Shared to FMK</h2>
        <KnotLoader v-if="loading" class="text-base-content" />
        <template v-else-if="share">
          <div class="flex flex-col gap-1 text-sm wrap-break-word">
            <p v-if="share.title" class="font-semibold">{{ share.title }}</p>
            <p v-if="share.text" class="line-clamp-6 whitespace-pre-line">{{ share.text }}</p>
            <p v-if="share.url && !share.text.includes(share.url)" class="truncate text-soft">
              {{ share.url }}
            </p>
            <p v-if="share.files.length" class="text-soft">
              {{ share.files.length }} image{{ share.files.length === 1 ? "" : "s" }}
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-primary flex-1" :disabled="saving" @click="edit">Edit</button>
            <button class="btn flex-1" :disabled="saving" @click="quickSave">
              <span v-if="saving" class="loading loading-spinner loading-sm"></span>
              Quick save
            </button>
          </div>
          <button class="btn btn-ghost btn-sm self-center" :disabled="saving" @click="discard">
            Discard
          </button>
        </template>
        <template v-else>
          <p class="text-soft">Nothing was shared, or it was saved already.</p>
          <RouterLink to="/knots" class="btn">Open your knots</RouterLink>
        </template>
      </div>
    </div>
  </div>
</template>
