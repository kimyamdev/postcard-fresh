(function () {
  // Recs shuffle — cycle the visible window of rec cards. Plain vanilla (no
  // Alpine) so it survives the cart drawer's innerHTML refresh and avoids
  // $root/x-data/initTree timing issues with nested components. Initial
  // visibility is set server-side via inline styles on the cells; this only
  // runs on click. `this` (the button) finds its own .pc-world-recs container.
  if (!window.pcShuffleRecs) {
    window.pcShuffleRecs = function (btn) {
      var root = btn.closest('.pc-world-recs');
      if (!root) return;
      var cells = root.querySelectorAll('.pc-world-recs__cell');
      var total = cells.length;
      var step = parseInt(root.getAttribute('data-recs-step'), 10) || 2;
      if (total <= step) return;
      var start = ((parseInt(root.getAttribute('data-recs-start'), 10) || 0) + step) % total;
      root.setAttribute('data-recs-start', start);
      for (var i = 0; i < total; i++) {
        var rel = ((i - start) % total + total) % total;
        cells[i].style.display = rel < step ? '' : 'none';
      }
    };
  }

  // Customer-dismissible rec blocks ("Order it again" / "From your fav worlds").
  // Clicking the "×" hides that block and remembers the choice in sessionStorage
  // (keyed by the block's data-recs-key), so it stays hidden across cart-drawer
  // re-renders for the current session, then comes back on the next visit.
  // Defined before the singleton guard so it's always available, like
  // pcShuffleRecs.
  if (!window.pcDismissRecs) {
    window.pcDismissRecs = function (btn) {
      var root = btn.closest('.pc-world-recs');
      if (!root) return;
      var key = root.getAttribute('data-recs-key');
      try { if (key) sessionStorage.setItem('pc-recs-hidden:' + key, '1'); } catch (e) {}
      root.style.display = 'none';
    };
  }
  if (!window.pcApplyHiddenRecs) {
    window.pcApplyHiddenRecs = function (scope) {
      var nodes = (scope || document).querySelectorAll('.pc-world-recs[data-recs-key]');
      Array.prototype.forEach.call(nodes, function (el) {
        var key = el.getAttribute('data-recs-key');
        try { if (key && sessionStorage.getItem('pc-recs-hidden:' + key) === '1') el.style.display = 'none'; } catch (e) {}
      });
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { window.pcApplyHiddenRecs(); });
    } else {
      window.pcApplyHiddenRecs();
    }
  }

  if (window.PostcardCart) return;

  const CART_DRAWER_SELECTOR = 'cart-drawer';
  const CART_BUBBLE_SELECTOR = '#cart-icon-bubble';

  async function refreshDrawer() {
    const r = await fetch('/?sections=cart-drawer');
    if (!r.ok) return;
    const data = await r.json();
    const drawer = document.querySelector(CART_DRAWER_SELECTOR);
    if (!drawer || !data['cart-drawer']) return;

    const parsed = new DOMParser().parseFromString(data['cart-drawer'], 'text/html');
    const newDrawerEl = parsed.querySelector('cart-drawer');
    const newInner = parsed.querySelector('.drawer__inner');
    const curInner = drawer.querySelector('.drawer__inner');
    if (!newInner || !curInner) return;

    curInner.innerHTML = newInner.innerHTML;
    if (newDrawerEl && newDrawerEl.classList.contains('is-empty')) {
      drawer.classList.add('is-empty');
    } else {
      drawer.classList.remove('is-empty');
    }

    if (window.Alpine && typeof window.Alpine.initTree === 'function') {
      window.Alpine.initTree(curInner);
    }

    if (window.pcApplyHiddenRecs) window.pcApplyHiddenRecs(curInner);

    const overlay = drawer.querySelector('#CartDrawer-Overlay');
    if (overlay && typeof drawer.close === 'function') {
      overlay.addEventListener('click', () => drawer.close());
    }
  }

  // Re-render the standalone /cart page sections in place (no full reload),
  // mirroring how the drawer refreshes. Covers both the line items and the
  // footer (subtotal/savings/total). No-op on pages without these sections.
  async function refreshCartPage() {
    const containers = document.querySelectorAll('#main-cart-items, #main-cart-footer');
    if (!containers.length) return;
    await Promise.all(Array.from(containers).map(async (container) => {
      const sectionId = container.dataset.id;
      if (!sectionId) return;
      try {
        const r = await fetch(`${window.location.pathname}?section_id=${encodeURIComponent(sectionId)}`);
        if (!r.ok) return;
        const text = await r.text();
        const parsed = new DOMParser().parseFromString(text, 'text/html');
        const newContents = parsed.querySelector('.js-contents');
        const cur = container.querySelector('.js-contents');
        if (newContents && cur) {
          cur.innerHTML = newContents.innerHTML;
          if (window.Alpine && typeof window.Alpine.initTree === 'function') {
            window.Alpine.initTree(cur);
          }
        }
      } catch (_) {}
    }));
  }

  async function refreshBag() {
    try {
      const cart = await (await fetch('/cart.js')).json();
      document.querySelectorAll('[data-pc-cart-count]').forEach((el) => {
        el.textContent = String(cart.item_count);
      });
    } catch (_) {}
  }

  async function addItem(formData) {
    const r = await fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Accept': 'application/javascript' },
      body: formData
    });
    const data = await r.json();
    if (!r.ok) {
      const msg = data && (data.description || data.message) || 'Add to cart failed';
      throw new Error(msg);
    }
    await Promise.all([refreshDrawer(), refreshBag()]);
    tryApplyCocoVip();

    const item = (data.items && data.items[0]) || data;
    window.dispatchEvent(new CustomEvent('pc-just-added', {
      detail: {
        product_title: item.product_title || item.title || '',
        variant_title: item.variant_title || '',
        image: item.image || ''
      }
    }));

    const drawer = document.querySelector(CART_DRAWER_SELECTOR);
    if (drawer && typeof drawer.open === 'function') drawer.open();
    return data;
  }

  async function updateLine(key, qty) {
    const r = await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: key, quantity: qty })
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.description || 'Cart update failed');
    }
    await Promise.all([refreshDrawer(), refreshBag()]);
    // Removing/reducing a qualifying item can lower the cap below the current
    // bag count — trim the excess so the "1 bag per $25" rule still holds.
    await enforceGiftBagCap();
  }

  // Switch a cart line between one-off and subscription (or change frequency).
  // The Cart API requires the `line` index (not the line key) and `quantity`
  // when setting selling_plan; pass planId = null/'' to revert to one-time.
  async function setLinePlan(line, qty, planId) {
    const r = await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line: line, quantity: qty, selling_plan: planId || null })
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.description || err.message || 'Could not update subscription');
    }
    await Promise.all([refreshDrawer(), refreshBag(), refreshCartPage()]);
  }

  // Upgrade some-or-all of a one-off line to a subscription. Shopify can't split
  // a line, so we REDUCE the original one-off line and ADD `subQty` units of the
  // variant on the selling plan (a new line, since the plan differs).
  //
  // Order matters: reduce the one-off line FIRST, while its key is still valid.
  // Shopify line keys aren't stable across cart mutations, so adding first can
  // invalidate the one-off line's key and make the follow-up change fail with
  // "no valid id or line parameter".
  async function upgradeLineToPlan(opts) {
    var totalQty = opts.totalQty;
    var m = Math.max(1, Math.min(parseInt(opts.subQty, 10) || totalQty, totalQty));

    const changeRes = await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: opts.lineKey, quantity: totalQty - m })
    });
    if (!changeRes.ok) {
      const err = await changeRes.json().catch(() => ({}));
      throw new Error(err.description || err.message || 'Could not update one-off line');
    }

    const addRes = await fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: opts.variantId, quantity: m, selling_plan: opts.planId })
    });
    if (!addRes.ok) {
      const err = await addRes.json().catch(() => ({}));
      throw new Error(err.description || err.message || 'Could not add subscription');
    }

    await Promise.all([refreshDrawer(), refreshBag(), refreshCartPage()]);
  }

  // Christmas gift-bag upsell (cart drawer). Free bags are capped at ONE per $25
  // of qualifying spend: cap = floor(qualifying_subtotal / $25), where qualifying
  // excludes the bags themselves. Shoppers pick any mix of sizes via per-size
  // steppers; this sets one bag variant to `qty` and clamps so the combined
  // Small + Large quantity can't exceed the cap. Keyed by variant id, so the
  // single /cart/update.js call is atomic and immune to line-key churn (qty 0
  // removes the variant).
  const GIFT_BAG_THRESHOLD_CENTS = 2500;
  const GIFT_BAG_HANDLES = ['christmas-gift-bag-small', 'christmas-gift-bag-large'];

  async function setGiftBagQty(variantId, qty, maxTotal, otherVariantId) {
    qty = Math.max(0, parseInt(qty, 10) || 0);

    // Clamp against the cap even if the DOM is stale (e.g. a double-click past
    // the limit). The other size's current quantity eats into the shared cap.
    if (typeof maxTotal === 'number' && maxTotal >= 0) {
      let otherQty = 0;
      try {
        const cart = await (await fetch('/cart.js')).json();
        const o = cart.items.find((i) => i.variant_id === otherVariantId);
        otherQty = o ? o.quantity : 0;
      } catch (e) {}
      const allowed = Math.max(0, maxTotal - otherQty);
      if (qty > allowed) qty = allowed;
    }

    const updates = {};
    updates[variantId] = qty;
    const r = await fetch('/cart/update.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates: updates })
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.description || err.message || 'Could not update gift bag');
    }
    await Promise.all([refreshDrawer(), refreshBag(), refreshCartPage()]);
  }

  // Keep the free-bag count within the cap when the qualifying subtotal drops
  // (e.g. a qualifying item is removed or reduced). Re-computes the cap from
  // /cart.js — note cart.js line items carry `handle` but not product tags, so
  // bags are matched by their known handles — and trims any excess (Large first,
  // then Small). Only issues a write when a trim is actually needed, so it
  // converges and is cheap to call after every cart mutation. The guard prevents
  // re-entry from the refresh it triggers.
  let enforcingGiftBagCap = false;
  async function enforceGiftBagCap() {
    if (enforcingGiftBagCap) return;
    let cart;
    try {
      cart = await (await fetch('/cart.js')).json();
    } catch (e) {
      return;
    }
    let qualifyingCents = 0;
    let small = null;
    let large = null;
    (cart.items || []).forEach((i) => {
      if (i.handle === GIFT_BAG_HANDLES[0]) small = i;
      else if (i.handle === GIFT_BAG_HANDLES[1]) large = i;
      else qualifyingCents += i.final_line_price;
    });
    const smallQty = small ? small.quantity : 0;
    const largeQty = large ? large.quantity : 0;
    if (smallQty + largeQty === 0) return;

    const cap = Math.floor(qualifyingCents / GIFT_BAG_THRESHOLD_CENTS);
    let over = smallQty + largeQty - cap;
    if (over <= 0) return;

    // Trim Large first, then Small, until we're back within the cap.
    const trimLarge = Math.min(over, largeQty);
    const newLarge = largeQty - trimLarge;
    over -= trimLarge;
    const newSmall = smallQty - Math.min(over, smallQty);

    const updates = {};
    if (large) updates[large.variant_id] = newLarge;
    if (small) updates[small.variant_id] = newSmall;

    enforcingGiftBagCap = true;
    try {
      await fetch('/cart/update.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: updates })
      });
      await Promise.all([refreshDrawer(), refreshBag(), refreshCartPage()]);
    } catch (e) {
      // Leave the cart as-is on failure; next mutation re-checks.
    } finally {
      enforcingGiftBagCap = false;
    }
  }

  // Set the same quantity on every line of a Mix & Match bundle in one request,
  // so the 3 items move together. keysCsv is a comma-separated list of line keys.
  async function updateBundle(keysCsv, qty) {
    const keys = String(keysCsv).split(',').map((s) => s.trim()).filter(Boolean);
    if (!keys.length) return;
    const updates = {};
    keys.forEach((k) => { updates[k] = qty; });
    const r = await fetch('/cart/update.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates: updates })
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.description || 'Cart update failed');
    }
    await Promise.all([refreshDrawer(), refreshBag()]);
    // A bundle qty change moves the qualifying subtotal — re-check the bag cap.
    await enforceGiftBagCap();
  }

  document.addEventListener('submit', async (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (!form.classList.contains('pc-pdp-buy__form')) return;
    e.preventDefault();
    const cta = form.querySelector('button[type="submit"]');
    // Small "+" quick-add buttons get a CSS spinner ("Adding…" text overflows the
    // tiny button); everything else keeps the text label.
    const isQuickAdd = cta && cta.classList.contains('pc-quick-add__btn');
    const ctaText = cta ? cta.textContent : '';
    if (cta) {
      cta.disabled = true;
      if (isQuickAdd) {
        cta.classList.add('is-loading');
      } else {
        cta.dataset.pcOriginalText = ctaText;
        cta.textContent = 'Adding…';
      }
    }
    try {
      await addItem(new FormData(form));
    } catch (err) {
      console.error('[postcard-cart] add failed', err);
      window.location.assign('/cart');
    } finally {
      if (cta) {
        cta.disabled = false;
        if (isQuickAdd) {
          cta.classList.remove('is-loading');
        } else {
          cta.textContent = cta.dataset.pcOriginalText || ctaText;
        }
      }
    }
  }, true);

  // Smile VIP — auto-apply free-shipping discount code for Villa tier when
  // window.PostcardCustomer.villaShippingCode is non-empty. Skipped if the
  // merchant prefers an automatic discount tied to a customer segment.
  let villaApplied = false;
  async function tryApplyVillaShipping() {
    if (villaApplied) return;
    const c = window.PostcardCustomer;
    if (!c || !c.isVilla || !c.villaShippingCode) return;
    villaApplied = true;
    try {
      const cart = await (await fetch('/cart.js')).json();
      if ((cart.discount_codes || []).some(d => d.code === c.villaShippingCode && d.applicable)) return;
      await fetch('/cart/update.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ discount: c.villaShippingCode })
      });
      await Promise.all([refreshDrawer(), refreshBag()]);
    } catch (e) {
      villaApplied = false;
    }
  }
  // Smile VIP — auto-apply the Coconut Beach pouch code (COCONUTVIP) for Club/
  // Villa members. The code discount is customer-segment-restricted, so it only
  // takes effect for them; it's re-checked as items are added (see addItem) so
  // it's present once the cart hits $50 Coconut Beach + the pouch.
  async function tryApplyCocoVip() {
    const c = window.PostcardCustomer;
    if (!c || !c.isCocoVip || !c.cocoVipCode) return;
    try {
      const cart = await (await fetch('/cart.js')).json();
      if ((cart.discount_codes || []).some((d) => d.code === c.cocoVipCode)) return;
      await fetch('/cart/update.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ discount: c.cocoVipCode })
      });
      await Promise.all([refreshDrawer(), refreshBag()]);
    } catch (e) { /* ignore */ }
  }

  function pcApplyVipCodes() { tryApplyVillaShipping(); tryApplyCocoVip(); }
  function pcInitVipCodes() {
    pcApplyVipCodes();
    // Also (re)apply after native Dawn <product-form> adds, which don't route
    // through PostcardCart.addItem — e.g. adding the Summer pouch from its own
    // product page. Dawn publishes 'cart-update' on every such add, so the VIP
    // codes (incl. COCONUTVIP) get applied no matter how the item was added.
    // tryApplyCocoVip re-checks the cart and is a no-op once the code is on, so
    // the extra calls are idempotent (no loop).
    try {
      if (typeof subscribe === 'function' && typeof PUB_SUB_EVENTS !== 'undefined' && PUB_SUB_EVENTS.cartUpdate) {
        subscribe(PUB_SUB_EVENTS.cartUpdate, pcApplyVipCodes);
      }
    } catch (e) { /* pub/sub not available — on-load + addItem paths still cover it */ }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', pcInitVipCodes);
  } else {
    pcInitVipCodes();
  }

  // Keep the gift-bag cap honest on the standalone /cart page too. Native Dawn
  // cart updates publish PUB_SUB_EVENTS.cartUpdate ('cart-update'); re-check the
  // cap after those. Also reconcile once on cart-page load, in case the shopper
  // arrives with an over-cap cart from an earlier session. Both are no-ops when
  // the bag count is already within the cap.
  function initGiftBagCapWatchers() {
    try {
      if (typeof subscribe === 'function' && typeof PUB_SUB_EVENTS !== 'undefined' && PUB_SUB_EVENTS.cartUpdate) {
        subscribe(PUB_SUB_EVENTS.cartUpdate, () => { enforceGiftBagCap(); });
      }
    } catch (e) {}
    if (document.querySelector('#main-cart-items')) {
      enforceGiftBagCap();
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initGiftBagCapWatchers);
  } else {
    initGiftBagCapWatchers();
  }

  window.PostcardCart = { addItem, updateLine, updateBundle, setGiftBagQty, enforceGiftBagCap, setLinePlan, upgradeLineToPlan, refreshDrawer, refreshCartPage, refreshBag, tryApplyVillaShipping, tryApplyCocoVip };
})();
