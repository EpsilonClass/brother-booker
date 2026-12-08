import type { PledgeClass, Profile, ProgressItem } from '../lib/types'

/**
 * The interview-order rule, applied in the client until the server enforces it.
 * A pledge interviews the class directly above their own first. The class above that
 * unlocks only when every brother in the first class is done or exempt. Older classes
 * are never shown. "Above" means a lower `seq`; classes with no active brothers are skipped.
 * The server still returns every class and does not refuse bookings (see docs in the PR notes).
 */
export interface ClassGroup {
  cls: PledgeClass
  items: ProgressItem[]
  locked: boolean
  /** Done or exempt: nothing left to do with this brother. */
  finished: number
  /** Brothers still to interview (not done, not exempt). */
  left: number
}

export const isFinished = (i: ProgressItem) => i.status === 'completed' || i.status === 'exempt'

export function classGroups(me: Profile, classes: PledgeClass[], items: ProgressItem[]): ClassGroup[] {
  const mine = classes.find((c) => c.id === me.class_id)
  if (!mine) return []
  const eligible = classes
    .filter((c) => c.seq < mine.seq && items.some((i) => i.brother.class_id === c.id))
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 2)
  const groups: ClassGroup[] = []
  for (const cls of eligible) {
    const own = items.filter((i) => i.brother.class_id === cls.id)
    const finished = own.filter(isFinished).length
    const previous = groups[groups.length - 1]
    groups.push({
      cls,
      items: own,
      locked: !!previous && previous.left > 0,
      finished,
      left: own.length - finished,
    })
  }
  return groups
}

/** The class the pledge is working on now: the first unlocked class with brothers left. */
export const activeGroup = (groups: ClassGroup[]) => groups.find((g) => !g.locked && g.left > 0)
