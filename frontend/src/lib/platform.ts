const isApple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)

/** How to write the main shortcut key on this computer. */
export const MOD_KEY = isApple ? '⌘' : 'Ctrl'
