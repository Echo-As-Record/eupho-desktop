import { useLayoutEffect, useRef } from 'react'

// Native child views paint above the entire DOM, including modal dialogs.
// Hide rather than unload while the workspace owns an overlay.
export function WebSurface({ ticket, hidden }: { ticket: string; hidden: boolean }) {
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = slot.current!
    const hide = () => void window.ear.webLayout(ticket, null)
    if (hidden) {
      hide()
      return
    }
    const update = () => {
      const { x, y, width, height } = node.getBoundingClientRect()
      void window.ear.webLayout(ticket, { x, y, width, height })
    }
    const observer = new ResizeObserver(update)
    observer.observe(node)
    window.addEventListener('resize', update)
    update()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      hide()
    }
  }, [ticket, hidden])
  return <div className="web-surface" ref={slot} />
}
