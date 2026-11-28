/**
 * Time Trial records in localStorage: one entry per Stage and car (best Time, splits, Ghost, Conditions).
 * Falls back to memory if storage is unavailable or full.
 */
import { MemoryRecordStore, type RecordStore, type TrialRecord } from './sim/timeTrial'

const PREFIX = 'raleee.best.'

export class LocalRecordStore implements RecordStore {
  private readonly fallback = new MemoryRecordStore()

  get(stageId: string, carId: string): TrialRecord | null {
    try {
      const raw = localStorage.getItem(PREFIX + stageId + '|' + carId)
      if (raw) return JSON.parse(raw) as TrialRecord
    } catch {
      /* unreadable: treat as none */
    }
    return this.fallback.get(stageId, carId)
  }

  put(stageId: string, carId: string, record: TrialRecord): void {
    this.fallback.put(stageId, carId, record)
    try {
      localStorage.setItem(PREFIX + stageId + '|' + carId, JSON.stringify(record))
    } catch {
      /* storage full or blocked: kept in memory until reload */
    }
  }
}
