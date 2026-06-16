<script setup>
import ToolHistogram from './ToolHistogram.vue'
import Icon from './Icon.vue'

defineProps({ meta: { type: Object, required: true } })
const emit = defineEmits(['close'])
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-3 sm:p-8" @click.self="emit('close')">
    <div class="max-h-[80vh] w-[36rem] max-w-[90vw] overflow-hidden rounded-lg border border-border bg-surface shadow-2xl">
      <div class="flex items-center justify-between border-b border-border px-3 py-2">
        <span class="text-sm font-medium text-fg">Tool usage · {{ meta.slug || meta.sessionId.slice(0, 8) }}</span>
        <button class="rounded px-2 text-fg hover:bg-surface2" @click="emit('close')">
          <Icon name="close" :size="13" />
        </button>
      </div>
      <div class="max-h-[68vh] overflow-y-auto p-3">
        <ToolHistogram :histogram="meta.toolHistogram" expanded />
      </div>
    </div>
  </div>
</template>
