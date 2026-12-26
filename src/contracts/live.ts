import type { Candle, Quote } from './contracts'
import type { Status } from './scenario'
export interface Snapshot {
  id: string
  now: number
  open: number
  close: number
  seq: number
  speed: number
  status: Status
  quotes: Quote[]
}
export type Update = Snapshot & { bars: Record<string, Candle[]> }
export type RunInfo = {
  _id: string
  createdAt: string
  status: Status
  room: string
  settings?: { region?: import('./region').Region }
}
