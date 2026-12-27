<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import MarkdownRenderer from './MarkdownRenderer.vue'
import { styleForPlatform } from '../../shared/accelerators'
import { searchDocs, type DocHit } from '../../shared/assistant/docsSearch'
import { helpGroups } from '../help/pages'

/** Id of the page on show; null closes the window. */
const page = defineModel<string | null>('page', { required: true })

const groups = helpGroups(styleForPlatform(/Mac|iPhone|iPad|iPod/.test(navigator.platform)))
const pages = groups.flatMap((group) => group.pages)

const query = ref('')
const content = ref<HTMLElement | null>(null)

const current = computed(() => pages.find((p) => p.id === page.value) ?? pages[0])
const searching = computed(() => query.value.trim().length > 1)
const hits = computed(() => (searching.value ? searchDocs(pages, query.value, 12) : []))

watch(page, () => {
  query.value = ''
  content.value?.scrollTo?.({ top: 0 })
})

function openPage(id: string) {
  query.value = ''
  page.value = id
}

async function openHit(hit: DocHit) {
  openPage(hit.page)
  await nextTick()
  const headings = content.value?.querySelectorAll('h1, h2, h3, h4') ?? []
  const plain = hit.section.replace(/[`*]/g, '')
  const target = [...headings].find((heading) => heading.textContent === plain)
  target?.scrollIntoView?.()
}

/** The first plain words of a section. */
function snippet(markdown: string): string {
  const text = markdown.replace(/[#*`|>]|-{3,}/g, ' ').replace(/\s+/g, ' ').trim()
  return text.length > 160 ? `${text.slice(0, 157)}…` : text
}
</script>

<template>
  <!-- Escape is handled in App.vue, so that it closes only this window. -->
  <Dialog
    :visible="true"
    header="LLM Aggregator Help"
    modal
    :close-on-escape="false"
    :style="{ width: '940px', maxWidth: '94vw', height: 'min(720px, 88vh)' }"
    :content-style="{ flex: '1', minHeight: '0', display: 'flex' }"
    data-testid="help-dialog"
    @update:visible="page = null"
  >
    <div class="help">
      <nav class="help-nav">
        <InputText
          v-model="query"
          autofocus
          size="small"
          placeholder="Search help"
          aria-label="Search help"
          data-testid="help-search"
        />
        <template
          v-for="group in groups"
          :key="group.label"
        >
          <h4>{{ group.label }}</h4>
          <button
            v-for="item in group.pages"
            :key="item.id"
            type="button"
            class="help-link"
            :class="{ active: !searching && item.id === current.id }"
            :data-testid="`help-page-${item.id}`"
            @click="openPage(item.id)"
          >
            {{ item.title }}
          </button>
        </template>
      </nav>

      <div
        ref="content"
        class="help-content"
        tabindex="0"
        data-testid="help-content"
      >
        <template v-if="searching">
          <p class="help-note">
            {{ hits.length ? 'Best matches' : 'Nothing matches. Try other words.' }}
          </p>
          <button
            v-for="hit in hits"
            :key="hit.page + hit.section"
            type="button"
            class="help-hit"
            @click="openHit(hit)"
          >
            <strong>{{ hit.section === hit.title ? hit.title : `${hit.title} › ${hit.section}` }}</strong>
            <span>{{ snippet(hit.text) }}</span>
          </button>
        </template>
        <template v-else>
          <h2>{{ current.title }}</h2>
          <MarkdownRenderer :source="current.text" />
        </template>
      </div>
    </div>
    <template #footer>
      <Button
        label="Close"
        data-testid="help-close"
        @click="page = null"
      />
    </template>
  </Dialog>
</template>

<style scoped>
.help {
  display: flex;
  flex: 1;
  gap: 20px;
  min-width: 0;
  min-height: 0;
}

.help-nav {
  width: 220px;
  flex-shrink: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.help-nav h4 {
  margin: 14px 0 4px;
  font-size: 12px;
  color: var(--text-color-secondary);
}

.help-link,
.help-hit {
  border: none;
  background: transparent;
  color: var(--text-color);
  text-align: left;
  font: inherit;
  font-size: 13px;
  border-radius: 6px;
  cursor: pointer;
}

.help-link {
  padding: 6px 8px;
}

.help-link:hover,
.help-hit:hover {
  background: var(--surface-hover);
}

.help-link.active {
  background: var(--surface-200);
  font-weight: 600;
}

.help-content {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 0 12px 0 20px;
  border-left: 1px solid var(--border-color);
  outline: none;
}

.help-content h2 {
  margin: 0 0 12px;
  font-size: 20px;
}

.help-note {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--text-color-secondary);
}

.help-hit {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 10px;
}

.help-hit span {
  color: var(--text-color-secondary);
  font-size: 12px;
}
</style>
