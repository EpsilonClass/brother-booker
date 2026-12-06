import { useState } from 'react'

/** Plain white tooltip that follows the pointer. Spread `bind(text)` onto the hovered element. */
export function useTooltip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null)
  const bind = (text: string) => ({
    onMouseMove: (e: React.MouseEvent) => setTip({ text, x: e.clientX + 14, y: e.clientY + 18 }),
    onMouseLeave: () => setTip(null),
  })
  const node = tip ? (
    <div className="tooltip" style={{ left: Math.min(tip.x, window.innerWidth - 340), top: tip.y }}>
      {tip.text}
    </div>
  ) : null
  return { bind, node, hide: () => setTip(null) }
}
