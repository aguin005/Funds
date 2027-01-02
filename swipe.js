// Swipe a list row right for its main action (mark paid), or left to reveal Edit and Remove.
// A long swipe left removes it straight away. A quick flick counts too. Taps still work as normal.

const REVEAL = 152;
const PAY = 80; // how far right a row has to be to count as paid when it is let go
const FLICK = 0.5; // px per ms: faster than this, a short swipe is enough
// Past `edge` the row follows the finger less and less, instead of stopping dead.
const soft = (x, edge) => (x > edge ? edge + (x - edge) * 0.25 : x);

export function enableSwipe(list, { onRight, onEdit, onRemove }) {
  let drag = null;
  let open = null;
  let suppressClick = false;
  const settling = new WeakMap(); // rows on their way home, so one can be caught

  const rowOf = (li) => li.querySelector('.item-row');
  const setX = (row, x, settle) => {
    row.classList.toggle('is-settling', !!settle);
    row.style.transform = x ? `translateX(${x}px)` : '';
    row.parentElement.style.setProperty('--pull', `${Math.max(0, -x)}px`);
  };
  const close = (li) => {
    if (!li || !li.isConnected) {
      open = null;
      return;
    }
    setX(rowOf(li), 0, true);
    settling.set(li, setTimeout(() => li.classList.remove('dir-left', 'dir-right', 'is-armed'), 330));
    if (open === li) open = null;
  };

  list.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (ev.target.closest('.swipe-btns')) return;
    const li = ev.target.closest('.item[data-swipe]');
    if (open && open !== li) close(open);
    if (!li) return;
    drag = {
      li,
      row: rowOf(li),
      startX: ev.clientX,
      startY: ev.clientY,
      base: 0,
      x: 0,
      id: ev.pointerId,
      decided: false,
      swiping: false,
      width: li.offsetWidth,
      trail: [],
      allowRight: !!onRight && li.dataset.swipe === 'bill',
    };
  });

  list.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const dx = ev.clientX - drag.startX;
    const dy = ev.clientY - drag.startY;
    if (!drag.decided) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      drag.decided = true;
      drag.swiping = Math.abs(dx) > Math.abs(dy) * 1.2;
      if (!drag.swiping) {
        drag = null;
        return;
      }
      try { drag.row.setPointerCapture(ev.pointerId); } catch { /* not supported */ }
      // From where the row is now, open or still sliding, and without a jump.
      clearTimeout(settling.get(drag.li));
      drag.startX += Math.sign(dx) * 8;
      drag.base = new DOMMatrix(getComputedStyle(drag.row).transform).m41;
    }
    let x = drag.base + ev.clientX - drag.startX;
    x = drag.allowRight ? soft(x, drag.width * 0.6) : soft(x, 0);
    drag.x = x;
    drag.trail = [...drag.trail.slice(-3), [ev.timeStamp, ev.clientX]];
    drag.li.classList.toggle('dir-right', x > 0 && drag.allowRight);
    drag.li.classList.toggle('dir-left', x < 0);
    // What letting go right now would do shows on the row.
    drag.li.classList.toggle('is-armed', x > PAY || x < -drag.width * 0.55);
    setX(drag.row, x, false);
    ev.preventDefault();
  });

  const finish = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const { li, row, x, swiping, width, allowRight, trail, base } = drag;
    drag = null;
    if (!swiping) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 350);
    // A row's month is set only when it belongs to another month than the one being viewed.
    const { id, month } = li.dataset;
    // The speed over the last few moves. A finger that stopped before it let go has none.
    const [from, to] = [trail[0], trail.at(-1)];
    const speed = to && to[0] > from[0] && ev.timeStamp - to[0] < 60 ? (to[1] - from[1]) / (to[0] - from[0]) : 0;
    if (x > PAY ? allowRight && speed > -FLICK : allowRight && base === 0 && x > 24 && speed > FLICK) {
      li.classList.add('is-armed');
      // The row slides home first. Redrawn at once, it would snap back.
      close(li);
      setTimeout(() => onRight(id, month), 200);
    } else if (x < -width * 0.55) {
      setX(row, -width, true);
      setTimeout(() => onRemove(id, month), 200);
    } else if (x < -24 && (speed < -FLICK || (x < -60 && speed < FLICK))) {
      setX(row, -REVEAL, true);
      open = li;
    } else {
      close(li);
    }
  };
  list.addEventListener('pointerup', finish);
  list.addEventListener('pointercancel', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const { li } = drag;
    drag = null;
    close(li);
  });

  // Runs before the list's own click handlers, so a swipe never also opens the row.
  list.addEventListener('click', (ev) => {
    if (suppressClick) {
      ev.stopPropagation();
      ev.preventDefault();
      return;
    }
    const btn = ev.target.closest('[data-swipe-act]');
    if (btn) {
      ev.stopPropagation();
      const li = btn.closest('.item');
      close(li);
      if (btn.dataset.swipeAct === 'edit') onEdit(li.dataset.id);
      else onRemove(li.dataset.id, li.dataset.month);
      return;
    }
    if (open) {
      ev.stopPropagation();
      close(open);
    }
  }, true);

  document.addEventListener('pointerdown', (ev) => {
    if (open && !open.contains(ev.target)) close(open);
  });
}
