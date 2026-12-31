// Swipe a list row right for its main action (mark paid), or left to reveal Edit and Remove.
// A long swipe left removes it straight away. Taps still work as normal.

const REVEAL = 152;

export function enableSwipe(list, { onRight, onEdit, onRemove }) {
  let drag = null;
  let open = null;
  let suppressClick = false;

  const rowOf = (li) => li.querySelector('.item-row');
  const setX = (row, x, settle) => {
    row.classList.toggle('is-settling', !!settle);
    row.style.transform = x ? `translateX(${x}px)` : '';
  };
  const close = (li) => {
    if (!li || !li.isConnected) {
      open = null;
      return;
    }
    setX(rowOf(li), 0, true);
    setTimeout(() => li.classList.remove('dir-left', 'dir-right'), 230);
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
      base: open === li ? -REVEAL : 0,
      x: open === li ? -REVEAL : 0,
      id: ev.pointerId,
      decided: false,
      swiping: false,
      width: li.offsetWidth,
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
    }
    let x = drag.base + dx;
    if (x > 0 && !drag.allowRight) x = 0;
    if (x > 0) x = Math.min(x, drag.width * 0.7);
    drag.x = x;
    drag.li.classList.toggle('dir-right', x > 0);
    drag.li.classList.toggle('dir-left', x < 0);
    setX(drag.row, x, false);
    ev.preventDefault();
  });

  const finish = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const { li, row, x, swiping, width } = drag;
    drag = null;
    if (!swiping) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 350);
    // A row's month is set only when it belongs to another month than the one being viewed.
    const { id, month } = li.dataset;
    if (x > 80) {
      // The row slides home first. Redrawn at once, it would snap back.
      close(li);
      setTimeout(() => onRight(id, month), 200);
    } else if (x < -width * 0.55) {
      setX(row, -width, true);
      setTimeout(() => onRemove(id, month), 200);
    } else if (x < -60) {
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
