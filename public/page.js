// Allow native scrolling and taps, without page zoom. Canvas pointer events
// and touch-action:none remain under the renderer's control.
document.documentElement.style.touchAction = 'pan-x pan-y'
for (const type of ['gesturestart', 'gesturechange', 'touchmove']) {
  document.addEventListener(type, event => {
    if (event.target.closest?.('canvas') || event.touches?.length === 1) return
    event.preventDefault()
  }, { passive: false })
}
