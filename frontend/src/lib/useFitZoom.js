import { useLayoutEffect, useState } from 'react'

export function useFitZoom(boxRef, contentRef, min = 0.5) {
  const [zoom, setZoom] = useState(1)
  useLayoutEffect(() => {
    const box = boxRef.current
    const content = contentRef.current
    if (!box || !content) return
    const measure = () => {
      const current = Number(content.style.zoom) || 1
      const natural = content.getBoundingClientRect().height / current
      const avail = box.clientHeight
      if (!natural || !avail) return
      const next = Math.max(min, Math.min(1, (avail - 1) / natural))
      setZoom((z) => (Math.abs(z - next) < 0.005 ? z : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    ro.observe(content)
    return () => ro.disconnect()
  })
  return zoom
}
