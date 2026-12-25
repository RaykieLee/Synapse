export type ContextLook = 'map' | 'grid'

const CONTEXT_LOOK_KEY = 'synapse.gateway.contextLook'

function isContextLook(value: string | null): value is ContextLook {
  return value === 'map' || value === 'grid'
}

export function readContextLook(): ContextLook {
  try {
    const saved = localStorage.getItem(CONTEXT_LOOK_KEY)
    return isContextLook(saved) ? saved : 'map'
  } catch {
    return 'map'
  }
}

export function saveContextLook(look: ContextLook): void {
  try {
    localStorage.setItem(CONTEXT_LOOK_KEY, look)
  } catch {
    // View switching still works for this tab if persistence is unavailable.
  }
}
