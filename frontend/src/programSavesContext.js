import { createContext, useContext } from 'react'

export const ProgramSavesContext = createContext(null)

export function useProgramSaves() {
  return useContext(ProgramSavesContext)
}
