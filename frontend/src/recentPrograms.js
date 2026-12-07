const key = 'onevet-recent-programs'
const limit = 8

export function recentProgramIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(ids) ? [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, limit) : []
  } catch {
    return []
  }
}

export function rememberProgram(id) {
  if (!Number.isSafeInteger(id) || id <= 0) return
  try {
    localStorage.setItem(key, JSON.stringify([id, ...recentProgramIds().filter(previous => previous !== id)].slice(0, limit)))
  } catch {
    // The program page is available when browser storage is disabled.
  }
}
