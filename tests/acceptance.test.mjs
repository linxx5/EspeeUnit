// Acceptance checks for PRD v1.0 section 11.
// Runs the real index.html script in jsdom (no changes to the app for testing).
//   npm test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const SAVE_SETTLE = 1000; // must exceed the app's 800 ms history debounce
const sleep = ms => new Promise(r => setTimeout(r, ms));

const LOCALE = 'en-NG';
const fmt = (n, d = 2) => Number(n).toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });
const money = n => '₦' + fmt(n, 2);
const espeeFmt = n => fmt(n, 6);
const espee = (naira, rate = 2050) => espeeFmt(naira / rate);

function boot(options = {}) {
  const { dark = false, storage = {}, clipboard = true, confirmResult = true, online = true, share = false, standalone = false, relatedApps = null, session = {}, sw = false } = options;
  const state = { alerts: [], opened: [], copied: [], downloads: [], canvasText: [], confirmMessages: [], jsErrors: [], shared: [], prompts: [], sw: { registerCalls: 0, updateCalls: 0 } };
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', err => {
    if (!/Could not parse CSS/i.test(err.message)) state.jsErrors.push(err);
  });

  const dom = new JSDOM(html, {
    url: 'https://espeeunit.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      let prefersDark = dark;
      const mqListeners = [];
      window.matchMedia = q => ({
        media: q,
        get matches() {
          if (q.includes('prefers-color-scheme: dark')) return prefersDark;
          if (q.includes('display-mode: standalone')) return standalone;
          return false;
        },
        addEventListener(ev, fn) { if (ev === 'change') mqListeners.push(fn); },
        removeEventListener() {},
      });
      window.__setPrefersDark = v => { prefersDark = v; mqListeners.forEach(fn => fn({ matches: v })); };

      for (const [k, v] of Object.entries(storage)) window.localStorage.setItem(k, v);
      for (const [k, v] of Object.entries(session)) window.sessionStorage.setItem(k, v);

      if (relatedApps) {
        Object.defineProperty(window.navigator, 'getInstalledRelatedApps', {
          configurable: true,
          value: async () => relatedApps,
        });
      }
      if (sw) {
        const swListeners = {};
        const controller = sw === 'controlled' ? {} : null;
        state.sw.controller = controller;
        state.sw.fire = (type, ev = {}) => (swListeners[type] || []).forEach(fn => fn(ev));
        Object.defineProperty(window.navigator, 'serviceWorker', {
          configurable: true,
          value: {
            controller,
            addEventListener(type, fn) { (swListeners[type] ||= []).push(fn); },
            register: async () => {
              state.sw.registerCalls++;
              return { update: async () => { state.sw.updateCalls++; } };
            },
          },
        });
      }

      const dlgProto = (window.HTMLDialogElement || window.HTMLElement).prototype;
      dlgProto.showModal = function () { this.setAttribute('open', ''); };
      dlgProto.close = function () { this.removeAttribute('open'); };

      Object.defineProperty(window.navigator, 'clipboard', {
        configurable: true,
        value: clipboard ? { writeText: async t => { state.copied.push(t); } } : undefined,
      });
      let onlineState = online;
      Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => onlineState });
      window.__setOnline = v => { onlineState = v; window.dispatchEvent(new window.Event(v ? 'online' : 'offline')); };
      if (share) {
        Object.defineProperty(window.navigator, 'share', {
          configurable: true,
          value: async data => { state.shared.push(data); },
        });
      }
      window.open = url => { state.opened.push(url); return null; };
      window.alert = m => { state.alerts.push(String(m)); };
      window.confirm = m => { state.confirmMessages.push(String(m)); return confirmResult; };

      window.HTMLCanvasElement.prototype.getContext = function () {
        return { fillRect() {}, fillText(t) { state.canvasText.push(String(t)); } };
      };
      window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,STUB';
      window.HTMLAnchorElement.prototype.click = function () {
        state.downloads.push({ download: this.download, href: this.href });
      };
    },
  });

  const { window } = dom;
  const document = window.document;
  const $ = id => document.getElementById(id);
  return {
    window, document, state, $,
    type(id, value) {
      const el = $(id);
      el.value = value;
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    click(id) { $(id).click(); },
    setOnline(v) { window.__setOnline(v); },
    storage: key => window.localStorage.getItem(key),
    session: key => window.sessionStorage.getItem(key),
    historyItems: () => [...document.querySelectorAll('#historyList .historyitem')],
    storedHistory: () => JSON.parse(window.localStorage.getItem('espee_history') || 'null'),
  };
}

// Currency cards around the swap button, in DOM (and therefore visual) order.
const layout = app => [...app.document.querySelector('.calculator').children]
  .filter(el => el.classList.contains('field') || el.classList.contains('swaprow'))
  .map(el => el.classList.contains('swaprow') ? 'swap' : (el.querySelector('#espeeInput') ? 'espee' : 'naira'));
const roleOf = (app, inputId) => app.$(inputId).closest('.field').querySelector('.role').textContent;
const fieldOf = (app, inputId) => app.$(inputId).closest('.field');

describe('default rate and formatting', () => {
  test('1 Espees displays ₦2,050.00 at the default reference rate', () => {
    const app = boot();
    assert.equal(app.$('rateDisplay').textContent, '₦2,050.00');
    assert.equal(app.$('rateStatus').textContent, 'Default reference rate');
    assert.equal(app.$('ratePill').textContent, 'Reference rate');
    assert.equal(app.$('espeeInput').value, '1');
    assert.equal(app.$('nairaInput').value, '2,050.00');
    assert.equal(app.$('conversionResult').textContent, '₦2,050.00');
    assert.equal(app.$('formulaText').textContent, '1.000000 Espees × ₦2,050.00');
    assert.deepEqual(app.state.jsErrors, []);
  });

  test('entering ₦2,050 calculates 1.000000 Espees', () => {
    const app = boot();
    app.type('nairaInput', '2050');
    assert.equal(app.$('espeeInput').value, '1.000000');
    assert.equal(app.$('conversionResult').textContent, '1.000000 Espees');
    assert.equal(app.$('formulaText').textContent, '₦2,050.00 ÷ ₦2,050.00 per Espees');
  });

  test('thousands separators, two-decimal Naira, six-decimal Espees, full precision before rounding', () => {
    const app = boot();
    app.type('espeeInput', '1234.5');
    assert.equal(app.$('nairaInput').value, '2,530,725.00');
    assert.equal(app.$('conversionResult').textContent, '₦2,530,725.00');

    app.type('nairaInput', '2050.5');
    assert.equal(app.$('espeeInput').value, '1.000244'); // 2050.5 / 2050 = 1.000243902... rounded for display only
    assert.equal(app.$('conversionResult').textContent, '1.000244 Espees');

    app.type('espeeInput', '');
    assert.equal(app.$('nairaInput').value, '');
    assert.equal(app.$('conversionResult').textContent, '₦0.00');
  });

  test('swap switches the input direction', () => {
    const app = boot();
    app.type('espeeInput', '2');
    assert.equal(app.$('nairaInput').value, '4,100.00');
    app.click('swapBtn');
    app.type('nairaInput', '4100');
    assert.equal(app.$('espeeInput').value, '2.000000');
    assert.equal(app.$('conversionResult').textContent, '2.000000 Espees');
  });
});

describe('swap button swaps the currency card positions', () => {
  test('Espees starts on top as YOU SEND, the swap button sits between the cards, Naira is at the bottom as YOU RECEIVE', () => {
    const app = boot();
    assert.deepEqual(layout(app), ['espee', 'swap', 'naira']);
    assert.equal(roleOf(app, 'espeeInput'), 'YOU SEND');
    assert.equal(roleOf(app, 'nairaInput'), 'YOU RECEIVE');
    assert.match(html, /<div class="field"><label for="espeeInput"><span class="role">YOU SEND<\/span><span class="currency">ESPEES<\/span><\/label>/);
    assert.match(html, /<div class="swaprow"><button class="swap" id="swapBtn" aria-label="Swap currencies" title="Swap currencies"><svg /);
    assert.match(html, /id="swapBtn"[\s\S]*?<svg [^>]*aria-hidden="true">[\s\S]*?<\/svg><\/button><\/div>/, 'swap button uses the custom two-arrow SVG icon');
    assert.doesNotMatch(html, /id="swapBtn"[^>]*>↕/, 'the old glyph is gone');
    assert.match(html, /<div class="field"><label for="nairaInput"><span class="role">YOU RECEIVE<\/span><span class="currency">NIGERIAN NAIRA \(NGN\)<\/span><\/label>/);
  });

  test('clicking swap moves Naira up to the top and Espees down to the bottom, and a second click puts them back', () => {
    const app = boot();
    app.click('swapBtn');
    assert.deepEqual(layout(app), ['naira', 'swap', 'espee'], 'Naira takes the top position, Espees takes the bottom position');
    assert.equal(roleOf(app, 'nairaInput'), 'YOU SEND', 'the card now on top is the send card');
    assert.equal(roleOf(app, 'espeeInput'), 'YOU RECEIVE');
    assert.equal(app.$('nairaInput').value, '2,050.00', 'values stay with their currency cards');
    assert.equal(app.$('espeeInput').value, '1.000000');
    assert.equal(app.$('conversionResult').textContent, '1.000000 Espees');

    // The card now on top is the editable side.
    app.type('nairaInput', '10000');
    assert.equal(app.$('espeeInput').value, espee(10000));
    assert.equal(app.$('conversionResult').textContent, `${espee(10000)} Espees`);

    app.click('swapBtn');
    assert.deepEqual(layout(app), ['espee', 'swap', 'naira'], 'Espees moves back to the top, Naira back to the bottom');
    assert.equal(roleOf(app, 'espeeInput'), 'YOU SEND');
    assert.equal(roleOf(app, 'nairaInput'), 'YOU RECEIVE');
    assert.equal(app.$('espeeInput').value, espee(10000));
    assert.equal(app.$('nairaInput').value, '10,000.00');
    assert.equal(app.$('conversionResult').textContent, '₦10,000.00');

    app.type('espeeInput', '3');
    assert.equal(app.$('nairaInput').value, '6,150.00');
    app.click('swapBtn');
    assert.deepEqual(layout(app), ['naira', 'swap', 'espee'], 'and it keeps alternating on every click');
  });

  test('the rest of the calculator stays put when the cards swap (swap button between them, presets and buttons below)', () => {
    const app = boot();
    app.click('swapBtn');
    const kids = [...app.document.querySelector('.calculator').children];
    const idx = pred => kids.findIndex(pred);
    const top = idx(el => el.classList.contains('field'));
    const swap = idx(el => el.classList.contains('swaprow'));
    const bottom = kids.findIndex((el, i) => i > swap && el.classList.contains('field'));
    const presets = idx(el => el.classList.contains('presetshead'));
    const buttons = idx(el => el.classList.contains('btnrow'));
    assert.ok(top < swap && swap < bottom, 'cards sit on either side of the swap button');
    assert.ok(bottom < presets && presets < buttons, 'presets, result line and buttons stay in place below the cards');
    assert.equal(kids[top].querySelector('#nairaInput') !== null, true, 'Naira is the top card');
    assert.equal(kids[bottom].querySelector('#espeeInput') !== null, true, 'Espees is the bottom card');
    assert.equal(kids.filter(el => el.classList.contains('swaprow')).length, 1, 'still exactly one swap button');
    assert.equal(app.document.querySelector('label[for="nairaInput"]').closest('.field'), fieldOf(app, 'nairaInput'), 'label stays attached to its input');
    assert.equal(app.document.querySelector('label[for="espeeInput"]').closest('.field'), fieldOf(app, 'espeeInput'));
  });

  test('keyboard and screen-reader order follows the visual order after swapping', () => {
    const app = boot();
    app.click('swapBtn');
    const inputs = [...app.document.querySelectorAll('.calculator .field input')];
    assert.deepEqual(inputs.map(i => i.id), ['nairaInput', 'espeeInput'], 'the top card comes first in the DOM');
    assert.deepEqual(inputs.map(i => i.closest('.field').querySelector('.role').textContent), ['YOU SEND', 'YOU RECEIVE']);
    assert.ok(fieldOf(app, 'nairaInput').nextElementSibling.classList.contains('swaprow'), 'Naira card sits directly above the swap button');
    assert.ok(fieldOf(app, 'espeeInput').previousElementSibling.classList.contains('swaprow'), 'Espees card sits directly below the swap button');
    assert.equal(app.$('swapBtn').getAttribute('aria-label'), 'Swap currencies', 'the button describes its new action');
  });

  test('presets still fill Naira and compute Espees in either order', () => {
    const app = boot();
    app.click('swapBtn'); // Naira on top
    app.document.querySelector('[data-naira="50000"]').click();
    assert.equal(app.$('nairaInput').value, '50000');
    assert.equal(app.$('espeeInput').value, espee(50000));
    assert.equal(app.$('conversionResult').textContent, `${espee(50000)} Espees`);
    assert.deepEqual(layout(app), ['naira', 'swap', 'espee'], 'picking a preset does not undo the chosen order');
    assert.deepEqual([...app.document.querySelectorAll('.preset[aria-pressed="true"]')].map(b => b.dataset.naira), ['50000']);
  });

  test('typing in the bottom card still works whichever currency is on top', () => {
    const app = boot();
    app.click('swapBtn'); // Naira top, Espees bottom
    app.type('espeeInput', '5');
    assert.equal(app.$('nairaInput').value, '10,250.00');
    assert.equal(app.$('conversionResult').textContent, '₦10,250.00');
    assert.deepEqual(layout(app), ['naira', 'swap', 'espee'], 'typing does not move the cards');
  });

  test('the swap button is a cobalt gradient circle that blends with the light and dark app palette', () => {
    assert.match(html, /\.swap\{width:44px;height:44px;padding:0;border-radius:50%;border:1px solid rgba\(255,255,255,\.26\);background:linear-gradient\(145deg,#2f73e8 0%,#2259c7 50%,#102c68 100%\);color:#fff;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 0 0 5px var\(--panel\)/);
    assert.match(html, /\[data-theme="dark"\] \.swap\{[^}]*background:linear-gradient\(145deg,#79a5ff 0%,#4d7fe8 50%,#244a9e 100%\)[^}]*box-shadow:0 0 0 5px var\(--panel\)/);
    assert.match(html, /\.swap:hover\{[^}]*transform:translateY\(-1px\)/);
    assert.match(html, /\.swap:active\{transform:scale\(\.95\)\}/);
    assert.match(html, /\.swap:focus-visible\{outline:2px solid var\(--blue\);outline-offset:3px\}/);
    assert.match(html, /\.swap svg\{display:block;flex:none\}/);
  });

  test('the swap animation is subtle, respects reduced motion and leaves the layout untouched', () => {
    assert.match(html, /@keyframes swapUp\{from\{opacity:0;transform:translateY\(14px\)\}to\{opacity:1;transform:none\}\}/);
    assert.match(html, /@keyframes swapDown\{from\{opacity:0;transform:translateY\(-14px\)\}to\{opacity:1;transform:none\}\}/);
    assert.match(html, /\.field\.swapup\{animation:swapUp \.24s/);
    assert.match(html, /\.field\.swapdown\{animation:swapDown \.24s/);
    assert.match(html, /@media\(prefers-reduced-motion:reduce\)\{\.field\.swapup,\.field\.swapdown,\.swap\.spin\{animation:none\}\}/);
    assert.match(html, /\.swap\.spin\{animation:swapSpin \.24s/);
    assert.doesNotMatch(html, /@keyframes swapUp[^}]*translateX/, 'only vertical movement, so nothing can slide sideways on narrow phones');
    const app = boot();
    app.click('swapBtn');
    assert.ok(fieldOf(app, 'nairaInput').classList.contains('swapup'));
    assert.ok(fieldOf(app, 'espeeInput').classList.contains('swapdown'));
    assert.ok(app.$('swapBtn').classList.contains('spin'));
    app.click('swapBtn');
    assert.ok(fieldOf(app, 'espeeInput').classList.contains('swapup'));
    assert.ok(fieldOf(app, 'nairaInput').classList.contains('swapdown'));
    assert.equal(fieldOf(app, 'espeeInput').classList.contains('swapdown'), false, 'old animation class is cleared when the card changes role');
    assert.equal(fieldOf(app, 'nairaInput').classList.contains('swapup'), false);
  });
});

describe('input limits', () => {
  test('Naira input accepts at most two decimal places', () => {
    const app = boot();
    app.type('nairaInput', '1234.567');
    assert.equal(app.$('nairaInput').value, '1234.56');
    assert.equal(app.$('espeeInput').value, espee(1234.56));

    app.type('nairaInput', '0.999');
    assert.equal(app.$('nairaInput').value, '0.99');
    assert.equal(app.$('espeeInput').value, espee(0.99));
  });

  test('non-numeric characters are stripped instead of silently becoming zero', () => {
    const app = boot();
    app.type('nairaInput', '12abc3');
    assert.equal(app.$('nairaInput').value, '123');
    assert.equal(app.$('espeeInput').value, espee(123));

    app.type('nairaInput', '-50');
    assert.equal(app.$('nairaInput').value, '50');
    assert.equal(app.$('espeeInput').value, espee(50));

    app.type('nairaInput', '1,234.5');
    assert.equal(app.$('nairaInput').value, '1234.5');
    assert.equal(app.$('espeeInput').value, espee(1234.5));
  });

  test('Espees input accepts at most six decimal places', () => {
    const app = boot();
    app.type('espeeInput', '1.1234567');
    assert.equal(app.$('espeeInput').value, '1.123456');
    assert.equal(app.$('nairaInput').value, fmt(1.123456 * 2050, 2));
  });
});

describe('quick Naira presets', () => {
  test('all eight presets populate the calculator and calculate correctly', () => {
    const presets = [...boot().document.querySelectorAll('[data-naira]')];
    assert.deepEqual(presets.map(b => b.dataset.naira), ['500', '1000', '2000', '5000', '10000', '20000', '50000', '100000']);
    assert.deepEqual(presets.map(b => b.textContent), ['₦500', '₦1,000', '₦2,000', '₦5,000', '₦10,000', '₦20,000', '₦50,000', '₦100,000']);

    const app = boot();
    for (const amount of [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]) {
      app.document.querySelector(`[data-naira="${amount}"]`).click();
      assert.equal(app.$('nairaInput').value, String(amount));
      assert.equal(app.$('espeeInput').value, espee(amount));
      assert.equal(app.$('conversionResult').textContent, `${espee(amount)} Espees`);
    }
  });

  test('the selected quick amount is highlighted and stays in sync with typed values', () => {
    const app = boot();
    const pressed = () => [...app.document.querySelectorAll('[data-naira]')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.naira);
    assert.deepEqual(pressed(), [], 'no preset highlighted for the initial amount');

    app.document.querySelector('[data-naira="100000"]').click();
    assert.deepEqual(pressed(), ['100000']);

    app.document.querySelector('[data-naira="50000"]').click();
    assert.deepEqual(pressed(), ['50000'], 'highlight moves to the newly chosen preset');

    app.type('nairaInput', '12345');
    assert.deepEqual(pressed(), [], 'highlight clears when a non-preset amount is typed');

    app.type('nairaInput', '50000');
    assert.deepEqual(pressed(), ['50000'], 'typing a preset amount highlights it');
  });

  test('quick amounts use an even 4-column grid on phones and desktop', () => {
    assert.match(html, /\.presets\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\);gap:8px/);
    assert.match(html, /\.preset\[aria-pressed="true"\]\{border-color:var\(--blue\);background:var\(--soft\);color:var\(--blue\)/);
    assert.match(html, /@media\(max-width:360px\)\{\.presets\{gap:6px\}\.preset\{font-size:11px/);
    assert.match(html, /<div class="presetshead"><span id="presetsLabel">Quick Naira amounts<\/span><small>Tap an amount to get Espees<\/small><\/div>/);
    assert.match(html, /<div class="presets" role="group" aria-labelledby="presetsLabel">/);
  });

  test('presets are labelled and key controls meet the 44px touch-target guidance', () => {
    const app = boot();
    assert.equal(app.document.getElementById('presetsLabel').textContent, 'Quick Naira amounts');
    assert.equal(app.document.querySelector('.presets').getAttribute('role'), 'group');
    assert.equal(app.$('espeeInput').getAttribute('enterkeyhint'), 'next');
    assert.equal(app.$('nairaInput').getAttribute('enterkeyhint'), 'done');
    assert.equal(app.$('shareBtn').textContent, 'Share result');
    assert.match(html, /\.iconbtn\{width:44px;height:44px/);
    assert.match(html, /\.swap\{[^}]*width:44px;height:44px/);
    assert.match(html, /\.preset\{[^}]*min-height:44px/);
    assert.match(html, /\.primary\{[^}]*min-height:44px/);
    assert.match(html, /\.secondary\{[^}]*min-height:44px/);
    assert.match(html, /\.status\{display:flex;width:fit-content/);
  });
});

describe('Naira breakdown', () => {
  test('shows denominations, kobo remainder and the illustrative notice', () => {
    const app = boot();
    app.type('nairaInput', '1675.5');
    const out = app.$('nairaBreakdown').innerHTML;
    for (const piece of ['₦1,000', '₦500', '₦100', '₦50', '₦20', '₦5', '× 1', 'Kobo', '50 kobo', 'illustrative']) {
      assert.ok(out.includes(piece), `breakdown should include ${piece}`);
    }
  });
});

describe('settings and exchange rate', () => {
  test('changing the rate updates conversions and labels it as a custom rate', () => {
    const app = boot();
    app.click('settingsBtn');
    assert.ok(app.$('settingsDialog').hasAttribute('open'));
    assert.equal(app.$('rateInput').value, '2050');

    app.$('rateInput').value = '3000';
    app.click('saveSettings');
    assert.ok(!app.$('settingsDialog').hasAttribute('open'));
    assert.equal(app.storage('espee_rate'), '3000');
    assert.equal(app.$('ratePill').textContent, 'Custom rate');
    assert.equal(app.$('rateStatus').textContent, 'Custom rate · set just now');
    assert.equal(app.$('rateDisplay').textContent, '₦3,000.00');
    assert.equal(app.$('nairaInput').value, '3,000.00');
    assert.equal(app.$('rateResetRow').hidden, false, 'custom rate shows the reset link');
    assert.equal(app.$('rateUpdated').textContent, 'Instead of default ₦2,050.00');
    assert.ok(Number(app.storage('espee_rate_at')) > 0, 'custom rate timestamp is saved');
    assert.equal(app.$('toastMsg').textContent, 'Rate updated to ₦3,000.00');

    app.type('espeeInput', '2');
    assert.equal(app.$('nairaInput').value, '6,000.00');
    assert.equal(app.$('conversionResult').textContent, '₦6,000.00');

    // Restoring the default value goes back to the reference label.
    app.click('settingsBtn');
    app.$('rateInput').value = '2050';
    app.click('saveSettings');
    assert.equal(app.$('ratePill').textContent, 'Reference rate');
    assert.equal(app.$('rateStatus').textContent, 'Default reference rate');
    assert.equal(app.$('rateResetRow').hidden, true);
    assert.equal(app.storage('espee_rate_at'), null);
  });

  test('the rate card offers Change rate and Reset to default shortcuts', () => {
    const app = boot();
    app.click('rateEditBtn');
    assert.ok(app.$('settingsDialog').hasAttribute('open'), 'Change rate opens settings');
    assert.equal(app.$('rateInput').value, '2050');
    app.$('rateInput').value = '2500';
    app.click('saveSettings');

    app.click('rateResetBtn');
    assert.equal(app.$('rateDisplay').textContent, '₦2,050.00');
    assert.equal(app.$('ratePill').textContent, 'Reference rate');
    assert.equal(app.$('rateStatus').textContent, 'Default reference rate');
    assert.equal(app.$('rateResetRow').hidden, true);
    assert.equal(app.storage('espee_rate'), null);
    assert.equal(app.storage('espee_rate_at'), null);
    assert.equal(app.$('toastMsg').textContent, 'Rate reset to default (₦2,050.00)');
  });

  test('Reset to default in Settings fills the rate field without closing the dialog', () => {
    const app = boot({ storage: { espee_rate: '3000' } });
    app.click('settingsBtn');
    assert.equal(app.$('rateInput').value, '3000');
    app.click('resetRateSettings');
    assert.equal(app.$('rateInput').value, '2050');
    assert.ok(app.$('settingsDialog').hasAttribute('open'));
    app.click('saveSettings');
    assert.equal(app.$('ratePill').textContent, 'Reference rate');
    assert.equal(app.storage('espee_rate'), null);
  });

  test('a custom rate saved before this update still reads sensibly', () => {
    const app = boot({ storage: { espee_rate: '3000' } });
    assert.equal(app.$('rateStatus').textContent, 'Custom rate set by user');
    assert.equal(app.$('rateResetRow').hidden, false);
    assert.equal(app.$('rateUpdated').textContent, 'Instead of default ₦2,050.00');
  });

  test('a saved custom rate is restored on the next visit', () => {
    const app = boot({ storage: { espee_rate: '3000' } });
    assert.equal(app.$('ratePill').textContent, 'Custom rate');
    assert.equal(app.$('rateDisplay').textContent, '₦3,000.00');
    app.type('nairaInput', '6000');
    assert.equal(app.$('espeeInput').value, '2.000000');
  });

  test('zero, negative, empty and non-numeric rates are rejected', () => {
    const app = boot();
    for (const bad of ['0', '-5', '', 'abc']) {
      app.click('settingsBtn');
      app.$('rateInput').value = bad;
      app.click('saveSettings');
      assert.ok(app.$('settingsDialog').hasAttribute('open'), `dialog should stay open for "${bad}"`);
      assert.equal(app.state.alerts.length, 1, `alert shown for "${bad}"`);
      assert.equal(app.$('ratePill').textContent, 'Reference rate');
      assert.equal(app.$('rateDisplay').textContent, '₦2,050.00');
      assert.equal(app.storage('espee_rate'), null);
      app.click('cancelSettings');
      app.state.alerts.length = 0;
    }
  });

  test('invalid or negative stored rates are discarded, not used', () => {
    for (const bad of ['-5', '0', 'abc', 'Infinity', 'NaN']) {
      const app = boot({ storage: { espee_rate: bad } });
      assert.equal(app.$('rateDisplay').textContent, '₦2,050.00', `stored "${bad}" should fall back to the default`);
      assert.equal(app.$('rateStatus').textContent, 'Default reference rate');
      assert.equal(app.storage('espee_rate'), null, `stored "${bad}" should be removed`);
    }
  });
});

describe('history', () => {
  test('a calculation is recorded after typing pauses, with amount, rate and date/time', async () => {
    const app = boot();
    assert.ok(app.$('historyList').querySelector('.empty'));
    app.type('espeeInput', '10');
    assert.equal(app.historyItems().length, 0, 'debounced: not saved mid-typing');
    await sleep(SAVE_SETTLE);
    assert.equal(app.historyItems().length, 1);
    const text = app.$('historyList').textContent;
    assert.ok(text.includes('10.000000 Espees'));
    assert.ok(text.includes('₦20,500.00'));
    assert.ok(text.includes('Rate: ₦2,050.00'));
    const stored = app.storedHistory();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].e, 10);
    assert.equal(stored[0].n, 20500);
    assert.equal(stored[0].rate, 2050);
    assert.ok(!Number.isNaN(Date.parse(stored[0].at)));
  });

  test('continuous typing is coalesced into a single entry', async () => {
    const app = boot();
    app.type('espeeInput', '1');
    await sleep(300);
    app.type('espeeInput', '12');
    await sleep(300);
    app.type('espeeInput', '123');
    assert.equal(app.historyItems().length, 0);
    await sleep(SAVE_SETTLE);
    assert.equal(app.historyItems().length, 1);
    assert.equal(app.storedHistory()[0].e, 123);
  });

  test('an empty or zero amount is not recorded', async () => {
    const app = boot();
    app.type('espeeInput', '0');
    await sleep(SAVE_SETTLE);
    assert.equal(app.historyItems().length, 0);
    assert.equal(app.storage('espee_history'), null);
  });

  test('converting the same amount again does not duplicate the latest entry', async () => {
    const app = boot();
    app.type('espeeInput', '10');
    await sleep(SAVE_SETTLE);
    assert.equal(app.historyItems().length, 1);
    app.click('swapBtn');
    app.click('swapBtn');
    app.type('espeeInput', '10');
    await sleep(SAVE_SETTLE);
    assert.equal(app.historyItems().length, 1);
  });

  test('copy, share and receipt save immediately without waiting for the debounce', () => {
    for (const [action, check] of [
      ['copyBtn', app => assert.equal(app.state.copied.length, 1)],
      ['shareBtn', app => assert.equal(app.state.opened.length, 1)],
      ['receiptBtn', app => assert.equal(app.state.downloads.length, 1)],
    ]) {
      const app = boot();
      app.type('nairaInput', '500');
      app.click(action);
      check(app);
      assert.equal(app.storedHistory().length, 1, `${action} should flush history`);
      assert.equal(app.storedHistory()[0].n, 500);
      assert.ok(Math.abs(app.storedHistory()[0].e - 500 / 2050) < 1e-12);
    }
  });

  test('keeps at most the 20 most recent calculations, newest first', () => {
    const app = boot();
    for (let i = 1; i <= 25; i++) {
      app.type('nairaInput', String(i * 100));
      app.click('copyBtn'); // flushes the save synchronously
    }
    const stored = app.storedHistory();
    assert.equal(stored.length, 20);
    assert.equal(stored[0].n, 2500);
    assert.equal(stored[19].n, 600);
    assert.equal(app.historyItems().length, 20);
    assert.ok(app.historyItems()[0].textContent.includes('₦2,500.00'));
    assert.ok(app.historyItems()[19].textContent.includes('₦600.00'));
  });

  test('clear history empties the list at once (no confirm popup) and offers Undo', async () => {
    const app = boot();
    app.type('nairaInput', '500');
    app.click('copyBtn');
    await sleep(0); // let the async copy confirmation settle first
    assert.equal(app.historyItems().length, 1);
    app.click('clearHistory');
    assert.equal(app.state.confirmMessages.length, 0, 'no blocking confirm dialog');
    assert.equal(app.historyItems().length, 0);
    assert.deepEqual(app.storedHistory(), []);
    assert.ok(app.$('historyList').querySelector('.empty'));
    assert.equal(app.$('toastMsg').textContent, 'History cleared');
    assert.equal(app.$('toastAction').textContent, 'Undo');
    assert.equal(app.$('toastAction').hidden, false);
    assert.equal(app.$('toast').classList.contains('show'), true);

    app.click('toastAction');
    assert.equal(app.historyItems().length, 1, 'Undo restores the cleared list');
    assert.equal(app.storedHistory().length, 1);
    assert.equal(app.$('toastMsg').textContent, 'History restored');
  });

  test('tapping a history entry loads it back into the calculator; × removes one entry with Undo', () => {
    const now = new Date().toISOString();
    const seeded = JSON.stringify([
      { e: 10, n: 20500, rate: 2050, source: 'espee', at: now },
      { e: 50000 / 2050, n: 50000, rate: 2050, source: 'naira', at: now },
    ]);
    const app = boot({ storage: { espee_history: seeded } });
    assert.equal(app.historyItems().length, 2);
    assert.equal(app.document.querySelectorAll('.historymain').length, 2, 'each entry is a button');

    app.document.querySelectorAll('.historymain')[1].click();
    assert.equal(app.$('nairaInput').value, '50000');
    assert.equal(app.$('espeeInput').value, espee(50000));
    assert.equal(app.$('conversionResult').textContent, `${espee(50000)} Espees`);
    assert.deepEqual([...app.document.querySelectorAll('.preset[aria-pressed="true"]')].map(b => b.dataset.naira), ['50000']);
    assert.equal(app.$('toastMsg').textContent, 'Calculation loaded');

    app.document.querySelectorAll('.historydel')[0].click();
    assert.equal(app.historyItems().length, 1);
    assert.equal(app.storedHistory().length, 1);
    assert.equal(app.$('toastMsg').textContent, 'Calculation removed');
    assert.equal(app.$('toastAction').textContent, 'Undo');

    app.click('toastAction');
    assert.equal(app.historyItems().length, 2, 'Undo restores the removed entry');
    assert.equal(app.storedHistory().length, 2);
  });

  test('clearing history cancels a pending debounced save', async () => {
    const app = boot();
    app.type('nairaInput', '777');
    app.click('clearHistory');
    await sleep(SAVE_SETTLE);
    assert.equal(app.historyItems().length, 0);
    assert.equal(app.storage('espee_history'), null, 'the cancelled save never runs');
  });

  test('clearing a non-empty history cancels a pending save and Undo does not resurrect it', async () => {
    const app = boot();
    app.type('nairaInput', '500');
    app.click('copyBtn');
    await sleep(0); // let the async copy confirmation settle first
    app.type('nairaInput', '777'); // pending debounced save
    app.click('clearHistory');
    await sleep(SAVE_SETTLE);
    assert.equal(app.historyItems().length, 0);
    assert.deepEqual(app.storedHistory(), []);
    app.click('toastAction');
    await sleep(SAVE_SETTLE);
    assert.equal(app.historyItems().length, 1);
    assert.equal(app.storedHistory().length, 1);
    assert.equal(app.storedHistory()[0].n, 500);
  });

  test('history is restored on the next visit', () => {
    const first = boot();
    first.type('nairaInput', '4100');
    first.click('shareBtn');
    const saved = first.storage('espee_history');
    const second = boot({ storage: { espee_history: saved } });
    assert.equal(second.historyItems().length, 1);
    assert.ok(second.$('historyList').textContent.includes('2.000000 Espees'));
    assert.ok(second.$('historyList').textContent.includes('₦4,100.00'));
  });

  test('malformed or tampered stored history is ignored safely', () => {
    assert.equal(boot({ storage: { espee_history: 'not json' } }).historyItems().length, 0);
    assert.equal(boot({ storage: { espee_history: '{"a":1}' } }).historyItems().length, 0);
    assert.equal(boot({ storage: { espee_history: '42' } }).historyItems().length, 0);

    const tampered = JSON.stringify([
      { e: 1, n: 2050, rate: 2050, source: 'espee', at: '2026-01-01T00:00:00.000Z' },
      { e: '<img src=x onerror=alert(1)>', n: 1, rate: 2050, at: '2026-01-01T00:00:00.000Z' },
      { e: 1, n: 1, rate: -1, at: '2026-01-01T00:00:00.000Z' },
      { e: 1, n: 1, rate: 2050, at: 'not a date' },
      null,
    ]);
    const app = boot({ storage: { espee_history: tampered } });
    assert.equal(app.historyItems().length, 1);
    assert.equal(app.$('historyList').querySelector('img'), null);
  });
});

describe('appearance', () => {
  test('follows the device theme by default', () => {
    assert.equal(boot({ dark: false }).document.documentElement.dataset.theme, 'light');
    assert.equal(boot({ dark: true }).document.documentElement.dataset.theme, 'dark');
  });

  test('theme button toggles the visible theme, including from system preference', () => {
    const light = boot({ dark: false });
    light.click('themeBtn');
    assert.equal(light.document.documentElement.dataset.theme, 'dark');
    assert.equal(light.storage('espee_theme'), 'dark');
    light.click('themeBtn');
    assert.equal(light.document.documentElement.dataset.theme, 'light');
    assert.equal(light.storage('espee_theme'), 'light');

    // On a dark device with "system" selected, the first click must visibly switch to light.
    const dark = boot({ dark: true });
    assert.equal(dark.document.documentElement.dataset.theme, 'dark');
    dark.click('themeBtn');
    assert.equal(dark.document.documentElement.dataset.theme, 'light');
    assert.equal(dark.storage('espee_theme'), 'light');
    dark.click('themeBtn');
    assert.equal(dark.document.documentElement.dataset.theme, 'dark');
  });

  test('system preference follows live device changes until a manual choice is made', () => {
    const app = boot({ dark: false });
    app.window.__setPrefersDark(true);
    assert.equal(app.document.documentElement.dataset.theme, 'dark');
    app.window.__setPrefersDark(false);
    assert.equal(app.document.documentElement.dataset.theme, 'light');

    app.click('themeBtn'); // explicit dark
    app.window.__setPrefersDark(false);
    assert.equal(app.document.documentElement.dataset.theme, 'dark');
  });

  test('appearance can be chosen in Settings and persisted', () => {
    const app = boot();
    app.click('settingsBtn');
    assert.equal(app.$('themeSelect').value, 'system');
    app.$('themeSelect').value = 'dark';
    app.click('saveSettings');
    assert.equal(app.document.documentElement.dataset.theme, 'dark');
    assert.equal(app.storage('espee_theme'), 'dark');

    const next = boot({ storage: { espee_theme: 'dark' } });
    assert.equal(next.document.documentElement.dataset.theme, 'dark');
    next.click('settingsBtn');
    assert.equal(next.$('themeSelect').value, 'dark');

    const bogus = boot({ storage: { espee_theme: 'neon' } });
    assert.equal(bogus.document.documentElement.dataset.theme, 'light');
  });
});

describe('copy, share and PNG receipt', () => {
  test('copy result writes the summary and confirms', async () => {
    const app = boot();
    app.type('nairaInput', '500');
    app.click('copyBtn');
    await sleep(0);
    assert.equal(app.state.copied.length, 1);
    const text = app.state.copied[0];
    assert.ok(text.includes('0.243902 Espees = ₦500.00'));
    assert.ok(text.includes('Rate: 1 Espees = ₦2,050.00'));
    assert.ok(text.includes('informational only'));
    assert.equal(app.$('copyBtn').textContent, 'Copy result', 'button label stays stable');
    assert.equal(app.$('toastMsg').textContent, 'Result copied to clipboard');
    assert.equal(app.$('toast').classList.contains('show'), true);
    assert.equal(app.$('toastAction').hidden, true, 'no action button on a plain confirmation');
  });

  test('copy falls back to an alert when clipboard access is unavailable', async () => {
    const app = boot({ clipboard: false });
    app.type('nairaInput', '500');
    app.click('copyBtn');
    await sleep(0);
    assert.equal(app.state.copied.length, 0);
    assert.equal(app.state.alerts.length, 1);
    assert.ok(app.state.alerts[0].includes('0.243902 Espees = ₦500.00'));
    assert.equal(app.$('copyBtn').textContent, 'Copy result');
  });

  test('WhatsApp share opens wa.me with the encoded summary when no native share sheet exists', () => {
    const app = boot();
    app.type('nairaInput', '500');
    app.click('shareBtn');
    assert.equal(app.state.opened.length, 1);
    assert.ok(app.state.opened[0].startsWith('https://wa.me/?text='));
    const text = decodeURIComponent(app.state.opened[0].split('text=')[1]);
    assert.ok(text.includes('0.243902 Espees = ₦500.00'));
    assert.ok(text.includes('rate not verified'));
  });

  test('share prefers the native share sheet when the browser provides one', async () => {
    const app = boot({ share: true });
    app.type('nairaInput', '500');
    app.click('shareBtn');
    await sleep(0);
    assert.equal(app.state.shared.length, 1);
    assert.equal(app.state.opened.length, 0, 'no WhatsApp popup when the native sheet handles it');
    assert.ok(app.state.shared[0].text.includes('0.243902 Espees = ₦500.00'));
    assert.ok(app.state.shared[0].text.includes('rate not verified'));
  });

  test('PNG receipt downloads with branding, amounts, rate and disclaimer', () => {
    const app = boot();
    app.type('nairaInput', '500');
    app.click('receiptBtn');
    assert.equal(app.state.downloads.length, 1);
    assert.equal(app.state.downloads[0].download, 'espeeunit-conversion.png');
    assert.equal(app.state.downloads[0].href, 'data:image/png;base64,STUB');
    const drawn = app.state.canvasText;
    for (const expected of ['EspeeUnit', 'INFORMATIONAL CONVERSION RECORD', '0.243902 Espees', '₦500.00', '1 Espees = ₦2,050.00']) {
      assert.ok(drawn.includes(expected), `receipt should draw "${expected}"`);
    }
    assert.ok(drawn.some(t => t.includes('Independent calculator. Rate not independently verified. Not proof of payment.')), 'receipt disclaimer is drawn');
    assert.equal(app.$('toastMsg').textContent, 'Receipt saved as PNG');
  });
});

describe('remembering the last calculation', () => {
  test('the last Naira-side calculation is restored on the next visit', () => {
    const first = boot();
    first.type('nairaInput', '5000');
    const stored = JSON.parse(first.storage('espee_last'));
    assert.equal(stored.source, 'naira');
    assert.equal(stored.n, 5000);

    const second = boot({ storage: { espee_last: first.storage('espee_last') } });
    assert.equal(second.$('nairaInput').value, '5000');
    assert.equal(second.$('espeeInput').value, espee(5000));
    assert.equal(second.$('conversionResult').textContent, `${espee(5000)} Espees`);
    assert.deepEqual([...second.document.querySelectorAll('.preset[aria-pressed="true"]')].map(b => b.dataset.naira), ['5000']);
    assert.deepEqual(layout(second), ['naira', 'swap', 'espee'], 'the restored send currency (Naira) is on top again');
    assert.equal(roleOf(second, 'nairaInput'), 'YOU SEND');
  });

  test('a swapped order survives a reload because the last calculation remembers the direction', () => {
    const first = boot();
    first.click('swapBtn'); // Naira on top
    first.type('nairaInput', '8000');
    const second = boot({ storage: { espee_last: first.storage('espee_last') } });
    assert.deepEqual(layout(second), ['naira', 'swap', 'espee']);
    assert.equal(second.$('nairaInput').value, '8000');
    assert.equal(second.$('espeeInput').value, espee(8000));
    assert.equal(roleOf(second, 'nairaInput'), 'YOU SEND');
    assert.equal(roleOf(second, 'espeeInput'), 'YOU RECEIVE');

    second.click('swapBtn'); // back to Espees on top
    const third = boot({ storage: { espee_last: second.storage('espee_last') } });
    assert.deepEqual(layout(third), ['espee', 'swap', 'naira']);
    assert.equal(roleOf(third, 'espeeInput'), 'YOU SEND');
    assert.equal(third.$('espeeInput').value, espee(8000));
    assert.equal(third.$('conversionResult').textContent, '₦8,000.00');
  });

  test('the last Espees-side calculation and direction are restored', () => {
    const first = boot();
    first.type('espeeInput', '12');
    const second = boot({ storage: { espee_last: first.storage('espee_last') } });
    assert.equal(second.$('espeeInput').value, '12');
    assert.equal(second.$('nairaInput').value, '24,600.00');
    assert.equal(second.$('conversionResult').textContent, '₦24,600.00');

    // Direction is remembered too: typing into the Naira field continues in Naira→Espees mode.
    second.type('nairaInput', '4100');
    assert.equal(second.$('conversionResult').textContent, '2.000000 Espees');
  });

  test('missing, zero or tampered last-calculation data falls back to the default 1 Espees', () => {
    for (const bad of ['not json', '{}', '{"source":"naira","e":0,"n":0}', '{"source":"other","e":1,"n":2050}', '{"source":"espee","e":-2,"n":-4100}']) {
      const app = boot({ storage: { espee_last: bad } });
      assert.equal(app.$('espeeInput').value, '1', `stored "${bad}" should be ignored`);
      assert.equal(app.$('conversionResult').textContent, '₦2,050.00');
    }
  });
});

describe('connectivity notice and install banner', () => {
  test('offline notice is hidden while online and clears automatically when back online', () => {
    const app = boot();
    assert.equal(app.$('netBar').hidden, true, 'no offline notice while online');
    assert.equal(app.$('installBar').hidden, true, 'install banner stays hidden until the browser offers install');

    app.setOnline(false);
    assert.equal(app.$('netBar').hidden, false);
    assert.equal(app.$('toastMsg').textContent, "You're offline — the calculator still works");

    app.setOnline(true);
    assert.equal(app.$('netBar').hidden, true, 'offline notice goes away as soon as the browser is online');
    assert.equal(app.$('toastMsg').textContent, 'Back online');
  });

  test('a browser that starts offline shows the notice immediately', () => {
    const app = boot({ online: false });
    assert.equal(app.$('netBar').hidden, false);
    app.setOnline(true);
    assert.equal(app.$('netBar').hidden, true);
  });

  test('install banner appears when installable, yields to the offline notice, returns online and can be dismissed', async () => {
    const app = boot();
    const promptEvent = () => {
      const ev = new app.window.Event('beforeinstallprompt', { cancelable: true });
      ev.prompt = () => app.state.prompts.push('prompt');
      ev.userChoice = Promise.resolve({ outcome: 'accepted' });
      return ev;
    };
    app.window.dispatchEvent(promptEvent());
    assert.equal(app.$('installBar').hidden, false);

    app.setOnline(false);
    assert.equal(app.$('installBar').hidden, true, 'install banner yields to the offline notice');
    app.setOnline(true);
    assert.equal(app.$('installBar').hidden, false, 'install banner is back when online');

    app.click('installBtn');
    assert.deepEqual(app.state.prompts, ['prompt']);
    await sleep(0);
    assert.equal(app.$('installBar').hidden, true);

    const second = boot();
    second.window.dispatchEvent(promptEvent());
    assert.equal(second.$('installBar').hidden, false);
    second.click('installDismiss');
    assert.equal(second.$('installBar').hidden, true);
    assert.equal(second.storage('espee_install_dismissed'), '1');
    second.window.dispatchEvent(new second.window.Event('beforeinstallprompt', { cancelable: true }));
    assert.equal(second.$('installBar').hidden, true, 'a dismissed banner stays dismissed');
  });
});

describe('installed apps are not prompted to install again', () => {
  const installPrompt = (app, outcome = 'accepted') => {
    const ev = new app.window.Event('beforeinstallprompt', { cancelable: true });
    ev.prompt = () => app.state.prompts.push('prompt');
    ev.userChoice = Promise.resolve({ outcome });
    return ev;
  };

  test('after the user installs the app, the install banner never comes back', async () => {
    const app = boot();
    app.window.dispatchEvent(installPrompt(app, 'accepted'));
    assert.equal(app.$('installBar').hidden, false);

    app.click('installBtn');
    await sleep(0);
    assert.equal(app.storage('espee_installed'), '1', 'an accepted install is remembered');
    assert.equal(app.$('installBar').hidden, true);
    app.window.dispatchEvent(new app.window.Event('appinstalled')); // the browser confirms the install
    assert.equal(app.$('toastMsg').textContent, 'EspeeUnit installed');

    // The browser offers installation again later: no banner, no stale prompt.
    app.window.dispatchEvent(installPrompt(app, 'accepted'));
    assert.equal(app.$('installBar').hidden, true, 'an installed app is never asked to install again');
    app.click('installBtn');
    assert.deepEqual(app.state.prompts, ['prompt'], 'the install dialog is not offered a second time');

    // A later visit in a regular browser tab on the same device stays clean too.
    const revisit = boot({ storage: { espee_installed: '1' } });
    revisit.window.dispatchEvent(installPrompt(revisit));
    assert.equal(revisit.$('installBar').hidden, true);
  });

  test('dismissing the browser install dialog does not mark the app as installed', async () => {
    const app = boot();
    app.window.dispatchEvent(installPrompt(app, 'dismissed'));
    app.click('installBtn');
    await sleep(0);
    assert.equal(app.storage('espee_installed'), null);
    assert.notEqual(app.$('toastMsg').textContent, 'EspeeUnit installed');

    app.window.dispatchEvent(installPrompt(app));
    assert.equal(app.$('installBar').hidden, false, 'still installable, so the banner may return');
  });

  test('appinstalled (installed via browser UI or another tab) suppresses the banner', () => {
    const app = boot();
    app.window.dispatchEvent(installPrompt(app));
    assert.equal(app.$('installBar').hidden, false);

    app.window.dispatchEvent(new app.window.Event('appinstalled'));
    assert.equal(app.storage('espee_installed'), '1');
    assert.equal(app.$('installBar').hidden, true);
    assert.equal(app.$('toastMsg').textContent, 'EspeeUnit installed');

    app.window.dispatchEvent(installPrompt(app));
    assert.equal(app.$('installBar').hidden, true);
  });

  test('an app opened in standalone display mode records the install and hides the banner', () => {
    const app = boot({ standalone: true });
    assert.equal(app.storage('espee_installed'), '1');
    app.window.dispatchEvent(installPrompt(app));
    assert.equal(app.$('installBar').hidden, true, 'standalone installs are never prompted again');
    app.click('installBtn');
    assert.deepEqual(app.state.prompts, []);
  });

  test('a browser-reported installed related app suppresses the banner', async () => {
    const notInstalled = boot({ relatedApps: [] });
    await sleep(0);
    notInstalled.window.dispatchEvent(installPrompt(notInstalled));
    assert.equal(notInstalled.$('installBar').hidden, false, 'nothing installed yet, so the banner is allowed');
    assert.equal(notInstalled.storage('espee_installed'), null);

    const installed = boot({ relatedApps: [{ platform: 'webapp', id: 'https://linxx5.github.io/EspeeUnit/' }] });
    await sleep(0);
    assert.equal(installed.storage('espee_installed'), '1');
    installed.window.dispatchEvent(installPrompt(installed));
    assert.equal(installed.$('installBar').hidden, true);
  });

  test('installed users are told once when an app update has been applied', async () => {
    const fresh = boot();
    await sleep(600);
    assert.equal(fresh.$('toast').classList.contains('show'), false, 'ordinary launches show no update notice');

    const app = boot({ session: { espee_updated: '1' } });
    assert.equal(app.$('toast').classList.contains('show'), false, 'the notice waits for the reloaded page');
    await sleep(600);
    assert.equal(app.$('toastMsg').textContent, 'EspeeUnit updated to the latest version');
    assert.equal(app.$('toast').classList.contains('show'), true);
    assert.equal(app.session('espee_updated'), null, 'the update notice is shown only once');
  });

  test('a new service worker taking over reloads once and flags the update for the reloaded page', async () => {
    const app = boot({ sw: 'controlled' });
    await sleep(80); // let the window load handler register the service worker
    if (!app.state.sw.registerCalls) { app.window.dispatchEvent(new app.window.Event('load')); await sleep(0); }
    assert.ok(app.state.sw.registerCalls >= 1, 'service worker registered');
    assert.ok(app.state.sw.updateCalls >= 1, 'an update check runs right away');

    app.state.sw.fire('controllerchange');
    assert.equal(app.session('espee_updated'), '1', 'the update flag survives the automatic reload');
    assert.ok(app.state.jsErrors.some(e => /navigation/i.test(e.message || '')), 'the page reloads to pick up the new version');
  });

  test('the first ever service worker install does not reload or claim an update, and returning to the app re-checks for updates', async () => {
    const first = boot({ sw: true }); // no controller yet: first install, not an update
    await sleep(80);
    if (!first.state.sw.registerCalls) { first.window.dispatchEvent(new first.window.Event('load')); await sleep(0); }
    first.state.sw.fire('controllerchange');
    assert.equal(first.session('espee_updated'), null, 'no reload loop and no "updated" notice on first install');

    const before = first.state.sw.updateCalls;
    first.document.dispatchEvent(new first.window.Event('visibilitychange'));
    assert.ok(first.state.sw.updateCalls > before, 'returning to the app checks for a new version');
  });

  test('a page claimed by the first install still reloads and shows the notice when a later update takes over', async () => {
    const app = boot({ sw: true }); // page loaded before any worker existed
    await sleep(80);
    if (!app.state.sw.registerCalls) { app.window.dispatchEvent(new app.window.Event('load')); await sleep(0); }

    app.state.sw.fire('controllerchange'); // the first worker claims this fresh page
    assert.equal(app.session('espee_updated'), null, 'the initial claim is not treated as an update');
    assert.equal(app.state.jsErrors.filter(e => /navigation/i.test(e.message || '')).length, 0, 'no reload on the initial claim');

    app.state.sw.fire('controllerchange'); // a new version takes over later in the same session
    assert.equal(app.session('espee_updated'), '1');
    assert.equal(app.state.jsErrors.filter(e => /navigation/i.test(e.message || '')).length, 1, 'reloads once to the new version');
    app.state.sw.fire('controllerchange'); // no reload loop
    assert.equal(app.state.jsErrors.filter(e => /navigation/i.test(e.message || '')).length, 1);
  });
});

describe('connectivity notice markup and toast styles', () => {
  test('connectivity notice markup and toast styles are present', () => {
    assert.match(html, /<div class="netbar" id="netBar" hidden role="status">/);
    assert.match(html, /<div class="installbar" id="installBar" hidden>/);
    assert.match(html, /<div class="toast" id="toast" role="status" aria-live="polite">/);
    assert.match(html, /\.toast\{position:fixed;[^}]*bottom:24px/);
    assert.match(html, /window\.addEventListener\('online',\(\)=>\{updateConnectivity\(\);showToast\('Back online'\);\}\)/);
    assert.match(html, /\$\('netBar'\)\.hidden=!off/);
  });
});

describe('hero and Espees wording', () => {
  test('hero has no tagline eyebrow and shows the Espees to Naira headline', () => {
    const app = boot();
    const hero = app.document.querySelector('.hero');
    assert.ok(hero);
    assert.equal(hero.querySelector('.eyebrow'), null, 'eyebrow tagline is removed');
    assert.doesNotMatch(hero.textContent, /Simple\s*•\s*Clear\s*•\s*Independent/);
    const headline = hero.querySelector('h1').innerHTML.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    assert.equal(headline, 'Espees to Naira, made simple.');
    assert.equal(app.document.title, 'EspeeUnit — Espees to Naira Calculator');
    assert.equal(app.document.querySelector('meta[name="description"]').content, 'EspeeUnit is an independent Espees and Nigerian Naira calculator.');
    assert.doesNotMatch(html, /\.eyebrow\{/, 'unused eyebrow styles are removed');
  });

  test('hero layout is responsive: two-line headline on phones, single line on tablet/desktop with a wider subtitle', () => {
    assert.ok(html.includes('@media(min-width:761px){.hero{margin:34px auto 38px}.hero h1 br{display:none}.hero p{max-width:720px;font-size:17px}}'));
    assert.match(html, /<h1>Espees to Naira,<br> made simple\.<\/h1>/, 'space after <br> so the single-line desktop headline keeps word spacing');

    // Desktop rule hides the forced break so the headline renders on a single line;
    // the space after <br> keeps "Naira, made" separated once the break is hidden.
    assert.ok(html.includes('@media(max-width:760px){') && html.includes('.hero{margin:26px auto 28px}'), 'phone spacing rule still present');
    assert.match(html, /<h1>Espees to Naira,<br> made simple\.<\/h1>/);
  });

  test('no bare "Espee" remains in the visible copy or shipped text files', () => {
    const app = boot();
    const visible = app.document.body.textContent.replace(/EspeeUnit/g, '');
    assert.doesNotMatch(visible, /Espee(?!s)/, 'visible copy should use "Espees" everywhere');
    assert.doesNotMatch(visible, /\bESPEE\b/, 'uppercase field label should read ESPEES');
    assert.match(visible, /Espees to Naira/);
    for (const file of ['index.html', 'manifest.webmanifest', 'README.txt']) {
      const text = readFileSync(path.join(root, file), 'utf8').replace(/EspeeUnit/g, '').replace(/ESPEEUNIT/g, '');
      assert.doesNotMatch(text, /Espee\b|ESPEE\b/, `${file} should not contain the singular "Espee"`);
    }
  });
});

describe('accessibility and disclosures', () => {
  test('results are announced, labels exist and every button has an accessible name', () => {
    const app = boot();
    const { document } = app;
    assert.equal(document.documentElement.lang, 'en');
    assert.equal(app.$('conversionResult').getAttribute('aria-live'), 'polite');
    assert.equal(app.$('conversionResult').getAttribute('aria-atomic'), 'true');

    const dialog = app.$('settingsDialog');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    assert.ok(labelledBy && document.getElementById(labelledBy), 'dialog is labelled by an existing element');
    assert.equal(document.getElementById(labelledBy).textContent, 'Calculator settings');
    const describedBy = dialog.getAttribute('aria-describedby');
    assert.ok(describedBy && document.getElementById(describedBy), 'dialog description exists');

    for (const id of ['espeeInput', 'nairaInput', 'rateInput', 'themeSelect']) {
      assert.ok(document.querySelector(`label[for="${id}"]`), `label for ${id}`);
    }
    for (const button of document.querySelectorAll('button')) {
      const name = (button.getAttribute('aria-label') || button.textContent || '').trim();
      assert.ok(name.length > 0, `button "${button.id || button.className}" needs an accessible name`);
    }
  });

  test('stylesheet provides a visible keyboard focus style', () => {
    assert.match(html, /:focus-visible\{[^}]*outline:3px solid var\(--blue\)/);
    assert.match(html, /\.field:focus-within\{[^}]*box-shadow/);
  });

  test('footer shows the 2026 copyright mark and notice', () => {
    const app = boot();
    const footer = app.document.querySelector('footer');
    const mark = footer.querySelector('.copyright .copy-mark');
    assert.ok(mark, 'copyright mark badge exists');
    assert.equal(mark.textContent, '©');
    assert.equal(footer.querySelector('.copyright').textContent.replace(/\s+/g, ' ').trim(), '© 2026 EspeeUnit. All rights reserved.');
    assert.match(footer.querySelector('.copyright').textContent, /^©\s+2026 EspeeUnit\. All rights reserved\.$/);
    assert.match(html, /\.copy-mark\{[^}]*border-radius:50%/);
    assert.equal(footer.querySelector('p').textContent.includes('independent calculation tool'), true, 'disclaimer paragraph is preserved');
  });

  test('independence and non-verification disclaimers are present', () => {
    const app = boot();
    const page = app.document.body.textContent;
    assert.match(page, /independent/i);
    assert.match(page, /not verified or guaranteed/i);
    assert.match(page, /not proof of a payment or transaction/i);
    assert.match(page, /does not imply official approval/i);
    assert.match(page, /does not independently verify the rate/i);
    assert.match(page, /default reference rate/i);
    assert.doesNotMatch(html, /loveworld[^<]*(logo|official)/i);
  });
});
