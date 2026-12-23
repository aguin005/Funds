// A large number keypad for entering amounts, like a trading app's order screen.

const BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11v12H9l-6-6z"/><path d="M12.5 9.5l5 5M17.5 9.5l-5 5"/></svg>';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];

export function createKeypad(root, onChange) {
  root.innerHTML = KEYS.map((k) => {
    const label = k === 'back' ? 'Delete' : k === '.' ? 'Decimal point' : k;
    return `<button type="button" data-key="${k}" aria-label="${label}">${k === 'back' ? BACK : k}</button>`;
  }).join('');

  const point = root.querySelector('[data-key="."]');
  let buf = '';
  // How many decimals fill in on their own: digits come in from the right, so with 2, typing
  // 1850 is 18.50 and the point key turns into 00. null when the point is typed, as for hours.
  let places = null;
  // After set(v, { replace: true }), the next digit starts a new number instead of adding to it.
  let fresh = false;
  const api = {
    press(k) {
      const digits = /^\d+$/.test(k);
      if (places != null ? k === '.' : k === '00') return;
      if (fresh && (k === '.' || digits)) buf = '';
      fresh = false;
      if (k === 'back') {
        buf = buf.slice(0, -1);
      } else if (places != null && digits) {
        const next = (buf + k).replace(/^0+/, '');
        if (next.length > 7 + places) return;
        buf = next;
      } else if (k === '.') {
        if (!buf.includes('.')) buf = `${buf || '0'}.`;
      } else if (digits) {
        const [whole, frac] = buf.split('.');
        if (frac !== undefined && frac.length >= 2) return;
        if (frac === undefined && whole.replace(/^0+/, '').length >= 7) return;
        buf = buf === '0' ? k : buf + k;
      } else {
        return;
      }
      onChange();
    },
    value: () => (places != null ? Number(buf) / 10 ** places : Math.round(Number(buf) * 100) / 100 || 0),
    // What has been typed, '' when nothing has.
    text: () => buf,
    set(v, { replace = false, places: auto = null } = {}) {
      places = auto;
      point.dataset.key = places != null ? '00' : '.';
      point.textContent = point.dataset.key;
      point.setAttribute('aria-label', places != null ? 'Double zero' : 'Decimal point');
      buf = '';
      if (v > 0) buf = String(places != null ? Math.round(v * 10 ** places) : Math.round(v * 100) / 100);
      fresh = replace && !!buf;
      onChange();
    },
  };
  root.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-key]');
    if (btn) api.press(btn.dataset.key);
  });
  return api;
}
