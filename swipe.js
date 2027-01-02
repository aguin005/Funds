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

const REST = 130; // ms a finger rests on a light before it takes hold. Less, and it scrolls the page
const NEAR = 18; // px around the light it started on, where nothing is taken yet, or any more

/**
 * Lets a finger run along the lights of a list. It rests on one for a moment, and then takes every
 * light it passes, down or up. Running back gives them back. Until it has rested, the page scrolls
 * and the row swipes as usual. A mouse has a wheel for scrolling, so it takes hold as it moves.
 *
 * `lights()` gives the rows with a light to take, top to bottom. `show(rows)` is told which ones are
 * taken at the moment, and gets null when the run ends without any. `take(rows)` gets the ones the
 * finger let go with. Returns `callOff()`, `inSight()` for the lights on the screen, and `nudge()`,
 * which shows a light on its way from the first of those to the next.
 */
export function enableRun(list, { lights, show, take }) {
  let wait = null; // a finger resting on a light: { li, x, y, timer }
  let run = null;
  let frame = 0;
  let mutedUntil = 0;
  let shown = null; // the light of a nudge
  const middle = (li) => { const b = li.querySelector('.check').getBoundingClientRect(); return b.top + b.height / 2; };

  function addTrail() {
    shown?.remove();
    shown = null;
    const trail = document.createElement('li');
    trail.className = 'run';
    trail.setAttribute('aria-hidden', 'true');
    trail.innerHTML = '<i></i><b></b>';
    list.append(trail);
    return trail;
  }

  function hold({ li, y }) {
    stopWaiting();
    const rows = lights();
    const start = rows.indexOf(li);
    if (start < 0) return;
    const home = list.getBoundingClientRect().top;
    const mids = rows.map((row) => middle(row) - home);
    const trail = addTrail();
    trail.lastElementChild.style.translate = `0 ${mids[start]}px`;
    run = { rows, mids, start, trail, y, grab: y - home - mids[start], taken: [], moved: false };
    list.classList.add('is-running');
    frame = requestAnimationFrame(follow);
  }

  // The rows from the one it started on to where the finger is now.
  function passed(at) {
    const { rows, mids, start } = run;
    if (Math.abs(at - mids[start]) <= NEAR || (at < mids[start] && !start)) return [];
    return rows.filter((_, i) => (at > mids[start] ? i >= start && (i === start || mids[i] <= at + 8) : i <= start && (i === start || mids[i] >= at - 8)));
  }

  function follow() {
    if (!run) return;
    // Near the edge of the screen the list comes along.
    const bar = document.querySelector('#tabbar').getBoundingClientRect();
    const [high, low] = bar.top > innerHeight / 2 ? [90, bar.top - 50] : [Math.max(90, bar.bottom + 40), innerHeight - 60];
    const push = run.y > low ? run.y - low : run.y < high ? run.y - high : 0;
    if (push && run.moved) scrollBy({ top: Math.max(-8, Math.min(8, push * 0.1)), behavior: 'instant' });
    const at = run.y - run.grab - list.getBoundingClientRect().top;
    const { mids, start, trail, taken } = run;
    const from = mids[start];
    const head = Math.max(mids[0] - 34, Math.min(Math.max(mids.at(-1), from + 34), at));
    trail.lastElementChild.style.translate = `0 ${head}px`;
    trail.firstElementChild.style.transform = `translateY(${from}px) scaleY(${(head - from) / 100})`;
    const now = passed(at);
    if (Math.abs(at - from) > NEAR) run.moved = true;
    if (run.moved && (!run.said || now.length !== taken.length || now[0] !== taken[0])) {
      run.said = true;
      run.taken = now;
      for (const row of taken) if (!now.includes(row)) row.classList.remove('is-out');
      for (const row of now) if (!taken.includes(row)) row.classList.add('is-out');
      show(now);
    }
    frame = requestAnimationFrame(follow);
  }

  // The middles of the lights that nothing covers, a message above the tab bar included.
  const inSight = () => lights().map(middle).filter((y) => y > 90 && y < innerHeight - 190);

  function nudge() {
    const home = list.getBoundingClientRect().top;
    const [from, to] = inSight();
    if (!to || run || wait) return;
    shown = addTrail();
    const trail = shown;
    const at = (y, opacity, offset) => ({ translate: `0 ${y - home}px`, opacity, offset });
    trail.lastElementChild.animate([at(from, 0, 0), at(from, 1, 0.15), at(to, 1, 0.5), at(from, 1, 0.85), at(from, 0, 1)], { duration: 1900, easing: 'linear', fill: 'both' })
      .onfinish = () => trail.remove();
  }

  function letGo(keep) {
    stopWaiting();
    shown?.remove();
    shown = null;
    if (!run) return;
    cancelAnimationFrame(frame);
    const { taken, trail, moved } = run;
    run = null;
    list.classList.remove('is-running');
    trail.remove();
    // A finger that only rested is a tap like any other.
    if (!moved) return;
    mutedUntil = performance.now() + 400;
    if (keep && taken.length) {
      take(taken);
      return;
    }
    for (const row of taken) row.classList.remove('is-out');
    show(null);
  }

  const lightAt = (ev) => ev.target.closest?.('.check[aria-pressed="false"]')?.closest('.item[data-swipe="bill"]');
  const stopWaiting = () => { clearTimeout(wait?.timer); wait = null; };

  list.addEventListener('touchstart', (ev) => {
    const li = ev.touches.length === 1 && lightAt(ev);
    if (!li) {
      letGo(false);
      return;
    }
    const { clientX: x, clientY: y } = ev.touches[0];
    wait = { li, x, y };
    wait.timer = setTimeout(hold, REST, wait);
  }, { passive: true });
  list.addEventListener('touchmove', (ev) => {
    const { clientX: x, clientY: y } = ev.touches[0];
    if (run) {
      if (ev.cancelable) ev.preventDefault();
      run.y = y;
    } else if (wait && Math.hypot(x - wait.x, y - wait.y) > 8) {
      stopWaiting();
    }
  }, { passive: false });
  list.addEventListener('touchend', (ev) => {
    if (run?.moved && ev.cancelable) ev.preventDefault();
    letGo(true);
  });
  list.addEventListener('touchcancel', () => letGo(false));

  list.addEventListener('pointerdown', (ev) => {
    const li = ev.pointerType === 'mouse' && !ev.button && lightAt(ev);
    if (li) wait = { li, x: ev.clientX, y: ev.clientY };
  });
  window.addEventListener('pointermove', (ev) => {
    if (ev.pointerType !== 'mouse') return;
    if (run && !ev.buttons) {
      letGo(false);
    } else if (run) {
      run.y = ev.clientY;
    } else if (wait) {
      const [dx, dy] = [Math.abs(ev.clientX - wait.x), Math.abs(ev.clientY - wait.y)];
      if (Math.max(dx, dy) < 5) return;
      if (dy > dx) hold(wait);
      else stopWaiting();
    }
  });
  window.addEventListener('pointerup', (ev) => { if (ev.pointerType === 'mouse') letGo(true); });
  window.addEventListener('resize', () => letGo(false));

  // While it runs, the row stays where it is, and letting go presses nothing.
  const around = list.parentElement;
  around.addEventListener('pointermove', (ev) => { if (run && ev.pointerType !== 'mouse') ev.stopPropagation(); }, true);
  around.addEventListener('click', (ev) => {
    if (performance.now() > mutedUntil) return;
    ev.stopPropagation();
    ev.preventDefault();
  }, true);
  around.addEventListener('contextmenu', (ev) => { if (run || wait) ev.preventDefault(); });
  return { callOff: () => letGo(false), inSight, nudge };
}
