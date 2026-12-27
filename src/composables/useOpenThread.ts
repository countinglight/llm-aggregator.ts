/** Shows a thread the way clicking it does: leaves the other views and opens its first Q&A. */
import { useQAStore } from '../stores/qaStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'

export function useOpenThread(): (threadId: string) => void {
  const threadStore = useThreadStore()
  const qaStore = useQAStore()
  const uiStore = useUIStore()

  return (threadId) => {
    threadStore.selectThread(threadId)
    uiStore.setLastUsedThreadId(threadId)
    uiStore.showAllQAs = false
    uiStore.showUnthreaded = false
    uiStore.showGlobalSearchResults = false
    const items = threadStore.threads[threadId]?.items ?? []
    if (items.length > 0) qaStore.selectPair(items[0])
    else qaStore.selectedPairId = null
  }
}
