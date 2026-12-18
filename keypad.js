// A large number keypad for entering amounts, like a trading app's order screen.

const BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11v12H9l-6-6z"/><path d="M12.5 9.5l5 5M17.5 9.5l-5 5"/></svg>';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];

export function createKeypad(root, onChange) {
  root.innerHTML = KEYS.map((k) => {
    const label = k === 'back' ? 'Delete' : k === '.' ? 'Decimal point' : k;
    return `<button type="button" data-key="${k}" aria-label="${label}">${k === 'back' ? BACK : k}</button>`;
  }).join('');

  let buf = '';
  // After set(v, { replace: true }), the next digit starts a new number instead of adding to it.
  let fresh = false;
  const api = {
    press(k) {
      if (fresh && (k === '.' || /^\d$/.test(k))) buf = '';
      fresh = false;
      if (k === 'back') {
        buf = buf.slice(0, -1);
      } else if (k === '.') {
        if (!buf.includes('.')) buf = `${buf || '0'}.`;
      } else if (/^\d$/.test(k)) {
        const [whole, frac] = buf.split('.');
        if (frac !== undefined && frac.length >= 2) return;
        if (frac === undefined && whole.replace(/^0+/, '').length >= 7) return;
        buf = buf === '0' ? k : buf + k;
      } else {
        return;
      }
      onChange();
    },
    value: () => (buf ? Math.round(Number(buf) * 100) / 100 || 0 : 0),
    text: () => buf,
    set(v, { replace = false } = {}) {
      buf = v > 0 ? String(Math.round(v * 100) / 100) : '';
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

// What the amount display shows while typing: "$1,234.5" keeps exactly what was typed.
export function padDisplay(buf, currency) {
  const frac = buf.includes('.') ? buf.split('.')[1] : null;
  const digits = frac ? frac.length : 0;
  let f;
  try {
    f = new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
  } catch {
    f = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  const parts = f.formatToParts(Number(buf || 0));
  if (frac === '') {
    const sep = f.formatToParts(1.5).find((p) => p.type === 'decimal')?.value || '.';
    const at = parts.map((p) => p.type).lastIndexOf('integer');
    parts.splice(at + 1, 0, { type: 'decimal', value: sep });
  }
  return parts.map((p) => p.value).join('');
}
