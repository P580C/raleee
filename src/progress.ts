/**
 * Championship progress in localStorage: money, owned cars, unlocked Championships and the one in
 * progress. Falls back to memory if storage is unavailable or full.
 */
import { MemoryProgressStore, type Progress, type ProgressStore } from './sim/championship'

const KEY = 'raleee.progress'

export class LocalProgressStore implements ProgressStore {
  private readonly fallback = new MemoryProgressStore()

  load(): Progress | null {
    try {
      const raw = localStorage.getItem(KEY)
      if (raw) return JSON.parse(raw) as Progress
    } catch {
      /* unreadable: start fresh */
    }
    return this.fallback.load()
  }

  save(p: Progress): void {
    this.fallback.save(p)
    try {
      localStorage.setItem(KEY, JSON.stringify(p))
    } catch {
      /* storage full or blocked: kept in memory until reload */
    }
  }
}
