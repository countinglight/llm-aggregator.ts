<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import type { AboutInfo } from '../global'

const emit = defineEmits<{ close: [] }>()

const info = ref<AboutInfo | null>(null)
const note = ref('')
const iconUrl = `${import.meta.env.BASE_URL}icons/llm-aggregator.png`

const lines = computed<[string, string][]>(() => {
  const about = info.value
  if (!about) return []
  return [
    ['Version', about.version],
    ['Build date', about.built ? new Date(about.built).toLocaleString() : 'Not recorded'],
    ['Electron', about.electron],
    ['Chromium', about.chromium],
    ['Node.js', about.node],
    ['V8', about.v8],
    ['System', about.os],
  ]
})

async function copy() {
  const text = ['LLM Aggregator', ...lines.value.map(([name, value]) => `${name}: ${value}`)].join('\n')
  try {
    await navigator.clipboard.writeText(text)
    note.value = 'Copied.'
  } catch {
    note.value = 'Could not copy.'
  }
}

onMounted(async () => {
  try {
    info.value = await window.api.appAbout()
  } catch {
    note.value = 'Version details are unavailable.'
  }
})
</script>

<template>
  <!-- Escape is handled in App.vue, so that it closes only this window. -->
  <Dialog
    :visible="true"
    header="About LLM Aggregator"
    modal
    :close-on-escape="false"
    :style="{ width: '460px', maxWidth: '94vw' }"
    data-testid="about-dialog"
    @update:visible="emit('close')"
  >
    <div class="about-head">
      <img
        :src="iconUrl"
        alt=""
        width="72"
        height="72"
      >
      <div>
        <strong>LLM Aggregator</strong>
        <p>A local, editable archive of the questions and answers from your LLM conversations.</p>
      </div>
    </div>
    <dl>
      <template
        v-for="[name, value] in lines"
        :key="name"
      >
        <dt>{{ name }}</dt>
        <dd>{{ value }}</dd>
      </template>
    </dl>
    <p class="about-legal">
      Copyright © 2022-2026 Vlad Sadovsky. MIT License. Built with Electron, Vue and PrimeVue.
    </p>
    <template #footer>
      <span class="about-note">{{ note }}</span>
      <Button
        label="Copy"
        icon="pi pi-copy"
        severity="secondary"
        outlined
        :disabled="!info"
        @click="copy"
      />
      <Button
        label="Close"
        data-testid="about-close"
        @click="emit('close')"
      />
    </template>
  </Dialog>
</template>

<style scoped>
.about-head {
  display: flex;
  align-items: center;
  gap: 14px;
}

.about-head strong {
  font-size: 18px;
}

.about-head p {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--text-color-secondary);
}

dl {
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  gap: 6px 12px;
  margin: 18px 0;
  font-size: 13px;
  user-select: text;
}

dt,
.about-legal,
.about-note {
  color: var(--text-color-secondary);
}

dd {
  margin: 0;
}

.about-legal,
.about-note {
  margin: 0;
  font-size: 12px;
}
</style>
