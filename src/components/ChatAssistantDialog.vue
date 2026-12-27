<script setup lang="ts">
/**
 * ChatAssistantDialog.vue
 * Tools → Connect Chat Assistant: add the app to a chat app, and turn chat
 * control on or off. Separate from Settings, whose Save writes a whole draft.
 */
import { onUnmounted, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import Message from 'primevue/message'
import ToggleSwitch from 'primevue/toggleswitch'
import { CHAT_APPS, type AssistantStatus, type ChatApp } from '../../shared/assistant/types'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ 'update:visible': [value: boolean] }>()

const chatApps = Object.entries(CHAT_APPS) as [ChatApp, string][]

const status = ref<AssistantStatus | null>(null)
/** Which button is working: a chat app, 'switch' or 'disconnect'. */
const busy = ref('')
const outcome = ref<{ ok: boolean; message: string } | null>(null)

const stopListening = window.api.onAssistantStatus((next) => {
  status.value = next
})
onUnmounted(stopListening)

async function run(name: string, action: () => Promise<void>) {
  busy.value = name
  outcome.value = null
  try {
    await action()
  } catch (error) {
    outcome.value = { ok: false, message: error instanceof Error ? error.message : String(error) }
  } finally {
    busy.value = ''
  }
}

const load = () => run('load', async () => {
  status.value = await window.api.assistantStatus()
})
watch(() => props.visible, (visible) => visible && void load(), { immediate: true })

const setEnabled = (enabled: boolean) => run('switch', async () => {
  status.value = await window.api.assistantSetEnabled(enabled)
})

const connect = (chatApp: ChatApp) => run(chatApp, async () => {
  outcome.value = await window.api.assistantConnect(chatApp)
})

const disconnect = () => run('disconnect', async () => {
  outcome.value = await window.api.assistantDisconnect()
})
</script>

<template>
  <Dialog
    :visible="visible"
    header="Connect Chat Assistant"
    :modal="true"
    :style="{ width: '620px', maxWidth: '94vw' }"
    data-testid="chat-assistant-dialog"
    @update:visible="(v: boolean) => emit('update:visible', v)"
  >
    <p>
      Ask Claude, ChatGPT or Gemini how this app works, have it search and organize your archive, or
      let it operate the window for you.
    </p>

    <h4>1. Add LLM Aggregator to your chat app</h4>
    <div class="button-row">
      <Button
        v-for="[id, label] in chatApps"
        :key="id"
        :label="`Add to ${label}`"
        severity="secondary"
        outlined
        size="small"
        :loading="busy === id"
        :disabled="busy !== ''"
        :data-testid="`chat-assistant-add-${id}`"
        @click="connect(id)"
      />
    </div>
    <Message
      v-if="outcome"
      :severity="outcome.ok ? 'success' : 'error'"
      :closable="false"
      class="outcome"
      data-testid="chat-assistant-outcome"
    >
      {{ outcome.message }}
    </Message>

    <h4>2. Let it use this app</h4>
    <div class="switch-row">
      <ToggleSwitch
        :model-value="status?.enabled ?? false"
        :disabled="busy !== ''"
        input-id="chat-assistant-enabled"
        data-testid="chat-assistant-switch"
        @update:model-value="setEnabled"
      />
      <label for="chat-assistant-enabled">Let a chat app use LLM Aggregator</label>
      <span
        class="hint"
        data-testid="chat-assistant-state"
      >{{ status?.running ? `On, port ${status.port}` : 'Off' }}</span>
    </div>
    <Message
      v-if="status?.error"
      severity="error"
      :closable="false"
    >
      {{ status.error }}
    </Message>
    <p class="hint">
      Whatever the chat app reads from your archive is sent to its provider as part of your
      conversation. Only programs on this computer can connect. Deleting, merging and resetting still
      need your confirmation here.
    </p>

    <template v-if="status?.recent.length">
      <h4>Recent requests</h4>
      <ul class="recent hint">
        <li
          v-for="(call, index) in status.recent"
          :key="index"
        >
          {{ new Date(call.at).toLocaleTimeString() }}
          <code>{{ call.name }}</code>{{ call.ok ? '' : ' (refused or failed)' }}
        </li>
      </ul>
    </template>

    <template #footer>
      <Button
        label="Disconnect Chat Apps"
        severity="secondary"
        text
        :loading="busy === 'disconnect'"
        :disabled="busy !== ''"
        data-testid="chat-assistant-disconnect"
        @click="disconnect"
      />
      <Button
        label="Close"
        @click="emit('update:visible', false)"
      />
    </template>
  </Dialog>
</template>

<style scoped>
p {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.5;
}

h4 {
  margin: 16px 0 8px;
  font-size: 14px;
}

.button-row,
.switch-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 13px;
}

.outcome {
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.hint {
  font-size: 12px;
  color: var(--text-color-secondary);
}

.recent {
  max-height: 140px;
  margin: 0;
  padding-left: 18px;
  overflow-y: auto;
}
</style>
