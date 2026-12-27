<script setup lang="ts">
/**
 * Filterable single-choice list, used where a menu command needs the user to
 * name a thread, Q&A, or tag. A native menu cannot list thousands of them.
 */
import { ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Listbox from 'primevue/listbox'
import Button from 'primevue/button'

const props = defineProps<{
  visible: boolean
  header: string
  submitLabel: string
  options: Array<{ id: string; name: string }>
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  submit: [id: string]
}>()

const pickedId = ref<string | null>(null)

watch(
  () => props.visible,
  (isVisible) => {
    if (isVisible) pickedId.value = null
  },
)

function submit() {
  if (pickedId.value) emit('submit', pickedId.value)
}
</script>

<template>
  <Dialog
    :visible="visible"
    :header="header"
    :modal="true"
    :style="{ width: '440px', maxWidth: '92vw' }"
    data-testid="item-picker-dialog"
    @update:visible="(v: boolean) => emit('update:visible', v)"
  >
    <Listbox
      v-model="pickedId"
      :options="options"
      option-label="name"
      option-value="id"
      filter
      filter-placeholder="Filter…"
      empty-message="Nothing to choose from"
      scroll-height="300px"
      :virtual-scroller-options="{ itemSize: 38 }"
      data-testid="item-picker-list"
    />
    <template #footer>
      <Button
        label="Cancel"
        severity="secondary"
        outlined
        @click="emit('update:visible', false)"
      />
      <Button
        :label="submitLabel"
        :disabled="!pickedId"
        data-testid="item-picker-submit"
        @click="submit"
      />
    </template>
  </Dialog>
</template>
