import { createContext } from 'react'

// Keep only a label draft in memory during the detour to the current user's profile.
// Photos, profile fields and previous decisions never enter history or browser storage.
export const LabelReturn = createContext<{ text: string, keep: (text: string) => void } | null>(null)
