import type { pairedResults } from '../model/pair'
import { createContext } from 'react'
import type { Bot, BotRun, ShotSource } from '../model/types'

export type PairLocation = Pick<ShotSource, 'botId' | 'runId' | 'index'>

export interface PairActions {
  results: ReturnType<typeof pairedResults>
  partner: Bot
  busy: boolean
  active: boolean
  cover?: string
  locate: (source: PairLocation) => void
  pass: (run: BotRun, index: number) => void
  jump?: PairLocation
}

export const PairContext = createContext<PairActions | null>(null)
