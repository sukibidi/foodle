// Foodle micro-interactions. See public/motion.css for the matching styles.

// Tip 1, pulse to confirm. One listener covers every button on the page, so a
// tap is confirmed at once even before its own request finishes.
document.addEventListener('click', (event) => {
  const button = event.target.closest?.('button, a.btn');
  if (!button || button.disabled) return;
  button.classList.remove('pulse');
  // Restart the animation on a button that was tapped again straight away.
  void button.offsetWidth;
  button.classList.add('pulse');
  button.addEventListener('animationend', () => button.classList.remove('pulse'), { once: true });
});

// The floating View cart bar pulses when its text changes (the item count or
// the total), even though nobody tapped the bar itself.
let lastCartLabel = '';
const watchCart = () => {
  const check = () => {
    const bar = document.querySelector('.bag-shortcut');
    const label = bar ? bar.textContent : '';
    // The first appearance only records the label, so it does not pulse.
    if (label && label !== lastCartLabel) {
      bar.classList.remove('pulse-cart');
      void bar.offsetWidth;
      bar.classList.add('pulse-cart');
      bar.addEventListener('animationend', () => bar.classList.remove('pulse-cart'), { once: true });
    }
    lastCartLabel = label;
  };
  new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true });
};
watchCart();

// Tip 2, expand the same element. Remember which element was used, so the next
// pop-up can grow out of it.
let lastTrigger = null;
document.addEventListener('pointerdown', (event) => {
  lastTrigger = event.target.closest?.('button, a.btn, .prod, .item-tile') || null;
}, { capture: true });
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  lastTrigger = event.target.closest?.('button, a.btn, .prod, .item-tile') || null;
}, { capture: true });

// Called by the Modal in ui.jsx. The origin is a point inside the pop-up's own
// box, so the pop-up grows from the side nearest the tapped element.
export function originFor(modal) {
  if (!lastTrigger || !modal) return '50% 60%';
  const from = lastTrigger.getBoundingClientRect();
  const box = modal.getBoundingClientRect();
  if (!from.width || !box.width) return '50% 60%';
  const x = Math.min(Math.max(from.left + from.width / 2, box.left), box.right) - box.left;
  const y = Math.min(Math.max(from.top + from.height / 2, box.top), box.bottom) - box.top;
  return `${(x / box.width * 100).toFixed(1)}% ${(y / box.height * 100).toFixed(1)}%`;
}
