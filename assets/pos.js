/* WC POS GST - stand-alone POS client (no build step). */
(function () {
  'use strict';
  var U = window.WCPGUtil, esc = U.esc;
  var CFG = window.WCPG;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };

  var S = {
    settings: {}, currency: '', canManage: false, user: '', categories: [],
    view: 'sell',
    products: [], page: 1, pages: 1, loading: false, error: '', search: '', cat: '',
    syncSince: 0, lastSync: null, syncing: false, syncError: '',
    cart: [], coupon: null, customer: null, held: []
  };

  function money(n) { return S.currency + U.num(n); }
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }

  // ---- API ------------------------------------------------------------------
  function qs(params) {
    var p = new URLSearchParams();
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      if (v !== undefined && v !== null && v !== '') p.append(k, v);
    });
    return p.toString();
  }

  async function refreshNonce() {
    var r = await fetch(CFG.ajaxUrl + '?action=rest-nonce', { credentials: 'same-origin' });
    if (r.ok) CFG.nonce = (await r.text()).trim();
  }

  async function api(path, opt) {
    opt = opt || {};
    var url = CFG.restUrl + path;
    var q = qs(opt.params);
    if (q) url += (url.indexOf('?') >= 0 ? '&' : '?') + q;
    function send() {
      return fetch(url, {
        method: opt.method || 'GET', credentials: 'same-origin',
        headers: { 'X-WP-Nonce': CFG.nonce, 'Content-Type': 'application/json' },
        body: opt.body ? JSON.stringify(opt.body) : undefined
      });
    }
    var res = await send();
    if (res.status === 403 || res.status === 401) {
      var j = await res.clone().json().catch(function () { return null; });
      if (j && j.code === 'rest_cookie_invalid_nonce') { await refreshNonce(); res = await send(); }
    }
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) throw new Error((data && data.message) || ('Request failed (' + res.status + ')'));
    return data;
  }

  // ---- UI helpers -------------------------------------------------------------
  function toast(msg, bad) {
    var t = document.createElement('div');
    t.className = 'toast' + (bad ? ' bad' : '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, bad ? 5000 : 2500);
  }

  function modal(title, html, opts) {
    opts = opts || {};
    var bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = '<div class="modal ' + (opts.wide ? 'wide' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<header><h2>' + esc(title) + '</h2><button class="x" data-x aria-label="Close">&times;</button></header>' +
      '<div class="mbody">' + html + '</div><footer class="mfoot"></footer></div>';
    $('#modals').appendChild(bg);
    var m = {
      el: bg, sticky: !!opts.sticky, body: $('.mbody', bg), foot: $('.mfoot', bg),
      close: function () { bg.remove(); if (opts.onClose) opts.onClose(); },
      actions: function (list) {
        m.foot.innerHTML = '';
        list.forEach(function (a) {
          var b = document.createElement('button');
          b.className = a.cls || 'ghost';
          b.textContent = a.label;
          b.onclick = a.onClick;
          if (a.id) b.id = a.id;
          m.foot.appendChild(b);
        });
        if (!list.length) m.foot.style.display = 'none';
      }
    };
    bg.__m = m;
    bg.addEventListener('mousedown', function (e) { if (e.target === bg && !m.sticky) m.close(); });
    $('[data-x]', bg).onclick = function () { if (!m.sticky) m.close(); };
    return m;
  }

  function busy(btn, on, label) {
    if (!btn) return;
    btn.disabled = on;
    if (label) btn.textContent = label;
  }

  // ---- Shell ------------------------------------------------------------------
  var VIEWS = [['sell', 'Sell'], ['inventory', 'Inventory'], ['khata', 'Khata'], ['sales', 'Sales']];

  function renderShell() {
    var views = VIEWS.slice();
    if (S.canManage) views.push(['reports', 'GST report']);
    $('#app').innerHTML =
      '<header class="top"><div class="brand">' + esc(S.settings.store_name || 'POS') + '</div>' +
      '<nav id="nav">' + views.map(function (v) {
        return '<button data-view="' + v[0] + '" class="' + (S.view === v[0] ? 'on' : '') + '">' + v[1] + '</button>';
      }).join('') + '</nav>' +
      '<div class="topr"><button id="live" class="live" title="Sync now"></button>' +
      '<span class="who">' + esc(S.user) + '</span>' +
      '<button id="fs" class="ghost sm" title="Full screen">&#x26F6;</button>' +
      (S.canManage ? '<a class="ghost sm" href="' + esc(CFG.adminUrl) + 'admin.php?page=wcpg" target="_blank">Settings</a>' : '') +
      '</div></header><main id="main"></main>';
    $('#nav').onclick = function (e) {
      var b = e.target.closest('[data-view]');
      if (b) go(b.dataset.view);
    };
    $('#live').onclick = function () { syncChanges(true); };
    $('#fs').onclick = function () {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    };
    renderLive();
  }

  function go(view) {
    S.view = view;
    $$('#nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === view); });
    ({ sell: viewSell, inventory: viewInventory, khata: viewKhata, sales: viewSales, reports: viewReports })[view]();
  }

  function renderLive() {
    var b = $('#live'); if (!b) return;
    var t = S.lastSync;
    var hh = function (n) { return String(n).padStart(2, '0'); };
    var label = S.syncError ? 'Sync problem' : (t ? 'Live ' + hh(t.getHours()) + ':' + hh(t.getMinutes()) + ':' + hh(t.getSeconds()) : 'Connecting');
    b.className = 'live' + (S.syncError ? ' bad' : '') + (S.syncing ? ' busy' : '');
    b.title = S.syncError ? S.syncError : 'Stock and prices sync every ' + S.settings.sync_seconds + 's. Click to sync now.';
    b.innerHTML = '<i></i>' + label;
  }

  // ---- Catalogue ----------------------------------------------------------------
  async function loadProducts(reset) {
    if (S.loading && !reset) return;
    var token = (loadProducts.token = (loadProducts.token || 0) + 1);
    S.loading = true; S.error = '';
    if (reset) { S.page = 1; S.products = []; }
    renderGrid();
    try {
      var next = reset ? 1 : S.page + 1;
      var res = await api('products', { params: { page: next, per_page: 40, search: S.search, category: S.cat } });
      if (token !== loadProducts.token) return;
      S.page = next; S.pages = res.total_pages;
      S.products = reset ? res.items : S.products.concat(res.items);
      if (reset && !S.search && !S.cat || !S.syncSince) { S.syncSince = res.server_time; }
      if (reset) { S.lastSync = new Date(); S.syncError = ''; renderLive(); }
    } catch (e) {
      if (token !== loadProducts.token) return;
      S.error = e.message;
    } finally {
      if (token === loadProducts.token) { S.loading = false; renderGrid(); }
    }
  }

  async function syncChanges(manual) {
    if (S.syncing || !S.syncSince) return;
    S.syncing = true; renderLive();
    try {
      var res = await api('products', { params: { since: Math.max(0, S.syncSince - 3) } });
      var changed = 0;
      res.items.forEach(function (p) {
        var i = S.products.findIndex(function (x) { return x.id === p.id; });
        if (p.status !== 'publish') { if (i >= 0) { S.products.splice(i, 1); changed++; } return; }
        if (i >= 0) { S.products[i] = p; changed++; }
        S.cart.forEach(function (l) {
          if (l.id === p.id) {
            l.product = p;
            if (p.manage_stock && !p.backorders && l.qty > p.stock) toast(p.name + ': only ' + p.stock + ' left in stock now', true);
          }
        });
      });
      S.syncSince = res.server_time;
      S.lastSync = new Date(); S.syncError = '';
      if (changed) { renderGrid(); renderTicket(); if (S.view === 'inventory') loadInventory(true); }
      if (manual) toast(changed ? changed + ' product(s) updated' : 'Already up to date');
    } catch (e) {
      S.syncError = e.message;
    } finally {
      S.syncing = false; renderLive();
    }
  }

  // ---- Sell view -----------------------------------------------------------------
  function viewSell() {
    $('#main').innerHTML =
      '<div class="sell"><section class="catalog">' +
      '<div class="searchrow"><input id="q" type="search" placeholder="Search products, or scan a barcode / SKU  (F2)" autocomplete="off" value="' + esc(S.search) + '">' +
      '<button id="reload" class="ghost" title="Reload catalogue">&#x21BB;</button></div>' +
      '<div class="cats" id="cats"></div><div class="grid" id="grid"></div></section>' +
      '<aside class="ticket" id="ticket"></aside></div>';

    var q = $('#q'), timer;
    q.oninput = function () {
      clearTimeout(timer);
      timer = setTimeout(function () { S.search = q.value.trim(); loadProducts(true); }, 350);
    };
    q.onkeydown = async function (e) {
      if (e.key !== 'Enter') return;
      clearTimeout(timer);
      var code = q.value.trim();
      if (!code) return;
      try {
        var p = await api('lookup', { params: { code: code } });
        await addProduct(p);
        q.value = ''; S.search = ''; loadProducts(true);
      } catch (err) {
        S.search = code; loadProducts(true);
      }
    };
    $('#reload').onclick = function () { loadProducts(true); };
    var grid = $('#grid');
    grid.onclick = function (e) {
      var t = e.target.closest('.tile'); if (!t) return;
      var p = S.products.find(function (x) { return String(x.id) === t.dataset.id; });
      addProduct(p);
    };
    grid.onscroll = function () {
      if (grid.scrollTop + grid.clientHeight > grid.scrollHeight - 300 && S.page < S.pages) loadProducts(false);
    };
    $('#cats').onclick = function (e) {
      var b = e.target.closest('[data-cat]'); if (!b) return;
      S.cat = b.dataset.cat; renderCats(); loadProducts(true);
    };
    $('#ticket').onclick = ticketClick;
    renderCats(); renderGrid(); renderTicket();
    q.focus();
  }

  function renderCats() {
    var el = $('#cats'); if (!el) return;
    var top = S.categories;
    el.innerHTML = '<button data-cat="" class="' + (S.cat === '' ? 'on' : '') + '">All</button>' +
      top.map(function (c) {
        return '<button data-cat="' + esc(c.slug) + '" class="' + (S.cat === c.slug ? 'on' : '') + '">' + esc(c.name) + '</button>';
      }).join('');
  }

  function renderGrid() {
    var g = $('#grid'); if (!g) return;
    if (S.error && !S.products.length) { g.innerHTML = '<div class="empty"><p>' + esc(S.error) + '</p><button class="primary" id="retry">Retry</button></div>'; $('#retry').onclick = function () { loadProducts(true); }; return; }
    if (!S.products.length) { g.innerHTML = '<div class="empty">' + (S.loading ? 'Loading products...' : 'No products found.') + '</div>'; return; }
    var low = S.settings.low_stock;
    g.innerHTML = S.products.map(function (p) {
      var out = !p.in_stock && !p.backorders;
      var badge = '';
      if (out) badge = '<em class="bd out">Out of stock</em>';
      else if (p.manage_stock && p.stock !== null) badge = '<em class="bd ' + (p.stock <= low ? 'low' : '') + '">' + p.stock + ' left</em>';
      var initials = esc(p.name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').slice(0, 2).map(function (w) { return w.charAt(0); }).join('').toUpperCase());
      return '<button class="tile' + (out ? ' out' : '') + '" data-id="' + p.id + '"' + (out ? ' disabled' : '') + '>' +
        '<span class="pic">' + (p.image ? '<img loading="lazy" alt="" src="' + esc(p.image) + '">' : '<span class="noimg">' + initials + '</span>') + badge +
        (p.on_sale ? '<em class="bd sale">Sale</em>' : '') + '</span>' +
        '<span class="nm">' + esc(p.name) + '</span>' +
        '<span class="pr">' + (p.type === 'variable' ? 'Choose option' : money(p.price)) + '</span></button>';
    }).join('') + (S.loading ? '<div class="more">Loading more...</div>' : '');
  }

  // ---- Cart ---------------------------------------------------------------------
  function saveCart() { lsSet('wcpg_cart', { cart: S.cart, coupon: S.coupon, customer: S.customer }); }

  async function addProduct(p) {
    if (!p) return;
    if (p.type === 'variable') {
      try {
        var vars = await api('products/' + p.id + '/variations');
        pickVariation(p, vars);
      } catch (e) { toast(e.message, true); }
      return;
    }
    addToCart(p);
  }

  function pickVariation(parent, vars) {
    var rows = vars.map(function (v) {
      var out = !v.in_stock && !v.backorders;
      return '<button class="vrow" data-vid="' + v.id + '"' + (out ? ' disabled' : '') + '><span>' +
        esc(v.name.replace(parent.name + ' - ', '')) + '<small>' + esc(v.sku || '') + (v.manage_stock ? ' &middot; ' + v.stock + ' in stock' : '') + (out ? ' &middot; out of stock' : '') +
        '</small></span><b>' + money(v.price) + '</b></button>';
    }).join('');
    var m = modal(parent.name, '<div class="vlist">' + (rows || '<p>No variations available.</p>') + '</div>');
    m.actions([{ label: 'Cancel', onClick: m.close }]);
    m.body.onclick = function (e) {
      var b = e.target.closest('[data-vid]'); if (!b) return;
      var v = vars.find(function (x) { return String(x.id) === b.dataset.vid; });
      if (addToCart(v)) m.close();
    };
  }

  function addToCart(p, qty) {
    qty = qty || 1;
    if (!p.in_stock && !p.backorders) { toast(p.name + ' is out of stock', true); return false; }
    var line = S.cart.find(function (l) { return l.id === p.id; });
    var max = (p.manage_stock && !p.backorders && p.stock !== null) ? p.stock : Infinity;
    var nq = (line ? line.qty : 0) + qty;
    if (nq > max) { toast('Only ' + max + ' of ' + p.name + ' in stock', true); return false; }
    if (line) { line.qty = nq; line.product = p; } else { S.cart.push({ id: p.id, product: p, qty: qty }); }
    saveCart(); renderTicket();
    return true;
  }

  function estimate(manual) {
    var qtyTotal = S.cart.reduce(function (s, l) { return s + l.qty; }, 0);
    var subtotal = S.cart.reduce(function (s, l) { return s + l.qty * l.product.price; }, 0);
    var coupon = 0;
    if (S.coupon) {
      var c = S.coupon;
      coupon = c.type === 'percent' ? subtotal * c.amount / 100 : (c.type === 'fixed_product' ? c.amount * qtyTotal : c.amount);
      coupon = Math.min(coupon, subtotal);
    }
    var after = subtotal - coupon, md = 0;
    if (manual && manual.value > 0) {
      md = manual.type === 'percent' ? after * Math.min(100, manual.value) / 100 : Math.min(after, manual.value);
    }
    var discount = coupon + md;
    var gstOn = S.settings.gst_enabled;
    var g = gstOn ? U.gstEstimate(S.cart.map(function (l) { return { amount: l.qty * l.product.price, rate: l.product.gst_rate }; }), discount, S.settings.price_mode)
      : { taxable: subtotal - discount, tax: 0, gross: subtotal - discount };
    return { qty: qtyTotal, subtotal: U.r2(subtotal), coupon: U.r2(coupon), manual: U.r2(md), discount: U.r2(discount), tax: g.tax, taxable: g.taxable, total: U.r2(g.gross) };
  }

  function renderTicket() {
    var t = $('#ticket'); if (!t) return;
    var e = estimate();
    var cust = S.customer;
    var lines = S.cart.map(function (l) {
      return '<li data-id="' + l.id + '"><div class="l1"><span class="nm">' + esc(l.product.name) + '</span><span class="amt">' + money(l.qty * l.product.price) + '</span></div>' +
        '<div class="l2"><span class="unit">' + money(l.product.price) + ' each</span><span class="qty">' +
        '<button data-act="dec" aria-label="Less">&minus;</button><b>' + l.qty + '</b><button data-act="inc" aria-label="More">+</button>' +
        '<button data-act="del" class="del" aria-label="Remove">&times;</button></span></div></li>';
    }).join('');
    t.innerHTML =
      '<div class="paper"><div class="th"><div><b>' + (S.cart.length ? e.qty + (e.qty === 1 ? ' item' : ' items') : 'New sale') + '</b>' +
      '<small>' + esc(S.user) + '</small></div><div class="tbtns">' +
      '<button data-act="hold"' + (S.cart.length ? '' : ' disabled') + '>Hold</button>' +
      '<button data-act="recall">Recall' + (S.held.length ? ' (' + S.held.length + ')' : '') + '</button>' +
      '<button data-act="clear"' + (S.cart.length ? '' : ' disabled') + '>Clear</button></div></div>' +
      '<button class="cust" data-act="customer">' + (cust ? '<b>' + esc(cust.name) + '</b><small>' + esc(cust.phone || '') + (cust.balance ? ' &middot; owes ' + money(cust.balance) : '') + '</small>' : '<span>Walk-in customer</span><small>Tap to choose a khata customer</small>') + '</button>' +
      '<ul class="lines">' + (lines || '<li class="none">Tap a product or scan a barcode</li>') + '</ul>' +
      '<dl class="sums">' +
      '<div><dt>Subtotal</dt><dd>' + money(e.subtotal) + '</dd></div>' +
      (S.coupon ? '<div><dt>Coupon ' + esc(S.coupon.code) + ' <button class="lnk" data-act="rmcoupon">remove</button></dt><dd>&minus;' + money(e.coupon) + '</dd></div>'
        : '<div><dt><button class="lnk" data-act="coupon"' + (S.cart.length ? '' : ' disabled') + '>Add coupon</button></dt><dd></dd></div>') +
      (S.settings.gst_enabled && S.cart.length ? '<div class="muted"><dt>' + (S.settings.price_mode === 'exclusive' ? 'GST added' : 'GST included') + '</dt><dd>' + money(e.tax) + '</dd></div>' : '') +
      '<div class="grand"><dt>Total</dt><dd>' + money(e.total) + '</dd></div></dl></div>' +
      '<button class="charge" data-act="charge"' + (S.cart.length ? '' : ' disabled') + '>Charge <span>' + money(e.total) + '</span> <kbd>F9</kbd></button>';
  }

  function ticketClick(ev) {
    var b = ev.target.closest('[data-act]'); if (!b) return;
    var act = b.dataset.act;
    var li = b.closest('li[data-id]');
    var line = li && S.cart.find(function (l) { return String(l.id) === li.dataset.id; });
    if (act === 'inc' && line) { addToCart(line.product, 1); return; }
    if (act === 'dec' && line) { line.qty -= 1; if (line.qty <= 0) S.cart = S.cart.filter(function (l) { return l !== line; }); saveCart(); renderTicket(); return; }
    if (act === 'del' && line) { S.cart = S.cart.filter(function (l) { return l !== line; }); saveCart(); renderTicket(); return; }
    if (act === 'clear') { if (!S.cart.length || confirm('Clear this sale?')) { S.cart = []; S.coupon = null; S.customer = null; saveCart(); renderTicket(); } return; }
    if (act === 'hold') return holdSale();
    if (act === 'recall') return recallSales();
    if (act === 'customer') return pickCustomer(function (c) { S.customer = c; saveCart(); renderTicket(); }, true);
    if (act === 'coupon') return couponDialog();
    if (act === 'rmcoupon') { S.coupon = null; saveCart(); renderTicket(); return; }
    if (act === 'charge') return openCheckout();
  }

  function holdSale() {
    var label = prompt('Label for this held sale (optional):', S.customer ? S.customer.name : '');
    if (label === null) return;
    S.held.push({ id: Date.now(), label: label, time: new Date().toLocaleTimeString(), cart: S.cart, coupon: S.coupon, customer: S.customer });
    lsSet('wcpg_held', S.held);
    S.cart = []; S.coupon = null; S.customer = null; saveCart(); renderTicket();
    toast('Sale held');
  }

  function recallSales() {
    if (!S.held.length) { toast('No held sales'); return; }
    var m = modal('Held sales', '<div class="vlist">' + S.held.map(function (h) {
      var total = h.cart.reduce(function (s, l) { return s + l.qty * l.product.price; }, 0);
      return '<div class="vrow2"><button data-hid="' + h.id + '" class="vrow"><span>' + esc(h.label || 'Held sale') + '<small>' + h.time + ' &middot; ' + h.cart.length + ' lines</small></span><b>' + money(total) + '</b></button>' +
        '<button class="ghost sm" data-del="' + h.id + '" title="Discard">&times;</button></div>';
    }).join('') + '</div>');
    m.actions([{ label: 'Close', onClick: m.close }]);
    m.body.onclick = function (e) {
      var d = e.target.closest('[data-del]');
      if (d) { S.held = S.held.filter(function (h) { return String(h.id) !== d.dataset.del; }); lsSet('wcpg_held', S.held); m.close(); renderTicket(); return; }
      var b = e.target.closest('[data-hid]'); if (!b) return;
      var h = S.held.find(function (x) { return String(x.id) === b.dataset.hid; });
      if (S.cart.length && !confirm('Replace the current sale?')) return;
      S.cart = h.cart; S.coupon = h.coupon; S.customer = h.customer;
      S.held = S.held.filter(function (x) { return x !== h; });
      lsSet('wcpg_held', S.held); saveCart(); renderTicket(); m.close();
    };
  }

  function couponDialog() {
    var m = modal('Apply coupon', '<label class="f">Coupon code<input id="cp" autocomplete="off"></label><p class="err" id="cperr"></p>');
    var go2 = async function () {
      var code = $('#cp', m.el).value.trim(); if (!code) return;
      try {
        S.coupon = await api('coupon', { params: { code: code } });
        saveCart(); renderTicket(); m.close();
      } catch (e) { $('#cperr', m.el).textContent = e.message; }
    };
    m.actions([{ label: 'Cancel', onClick: m.close }, { label: 'Apply', cls: 'primary', onClick: go2 }]);
    $('#cp', m.el).onkeydown = function (e) { if (e.key === 'Enter') go2(); };
    $('#cp', m.el).focus();
  }

  // ---- Customers (khata) picker / form ---------------------------------------------
  function pickCustomer(cb, allowNone) {
    var m = modal('Select customer', '<input id="cq" type="search" placeholder="Search name or phone" autocomplete="off"><div id="clist" class="vlist tall"></div>');
    var timer;
    async function load() {
      try {
        var r = await api('khata/customers', { params: { search: $('#cq', m.el).value.trim() } });
        $('#clist', m.el).innerHTML = r.items.map(function (c) {
          return '<button class="vrow" data-cid="' + c.id + '"><span>' + esc(c.name) + '<small>' + esc(c.phone || '-') + '</small></span><b class="' + (c.balance > 0 ? 'due' : 'ok') + '">' + (c.balance ? money(Math.abs(c.balance)) + (c.balance < 0 ? ' adv' : '') : 'Clear') + '</b></button>';
        }).join('') || '<p class="empty">No customers yet.</p>';
        m.__items = r.items;
      } catch (e) { toast(e.message, true); }
    }
    m.actions((allowNone ? [{ label: 'Walk-in (no customer)', onClick: function () { cb(null); m.close(); } }] : []).concat([
      { label: 'Cancel', onClick: m.close },
      { label: 'New customer', cls: 'primary', onClick: function () { customerForm(null, function (c) { cb(c); m.close(); }); } }
    ]));
    $('#cq', m.el).oninput = function () { clearTimeout(timer); timer = setTimeout(load, 250); };
    m.body.onclick = function (e) {
      var b = e.target.closest('[data-cid]'); if (!b) return;
      var c = (m.__items || []).find(function (x) { return String(x.id) === b.dataset.cid; });
      if (c) { cb(c); m.close(); }
    };
    load(); $('#cq', m.el).focus();
  }

  function customerForm(c, cb) {
    c = c || {};
    var m = modal(c.id ? 'Edit customer' : 'New khata customer',
      '<label class="f">Name *<input id="cf-name" value="' + esc(c.name || '') + '"></label>' +
      '<label class="f">Phone<input id="cf-phone" inputmode="tel" value="' + esc(c.phone || '') + '"></label>' +
      '<label class="f">GSTIN (optional)<input id="cf-gstin" value="' + esc(c.gstin || '') + '" style="text-transform:uppercase"></label>' +
      '<label class="f">Address<input id="cf-addr" value="' + esc(c.address || '') + '"></label>' +
      '<label class="f">Credit limit (0 = no limit)<input id="cf-limit" inputmode="decimal" value="' + esc(c.credit_limit || 0) + '"></label><p class="err" id="cf-err"></p>');
    m.actions([{ label: 'Cancel', onClick: m.close }, {
      label: 'Save', cls: 'primary', id: 'cf-save', onClick: async function () {
        var name = $('#cf-name', m.el).value.trim();
        if (!name) { $('#cf-err', m.el).textContent = 'Name is required.'; return; }
        var gstin = $('#cf-gstin', m.el).value.trim().toUpperCase();
        if (gstin && !U.validGstin(gstin)) { $('#cf-err', m.el).textContent = 'GSTIN is not valid.'; return; }
        var btn = $('#cf-save', m.el); busy(btn, true);
        try {
          var saved = await api('khata/customers' + (c.id ? '/' + c.id : ''), {
            method: 'POST', body: { name: name, phone: $('#cf-phone', m.el).value.trim(), gstin: gstin, address: $('#cf-addr', m.el).value.trim(), credit_limit: parseFloat($('#cf-limit', m.el).value) || 0 }
          });
          m.close(); if (cb) cb(saved);
        } catch (e) { $('#cf-err', m.el).textContent = e.message; busy(btn, false); }
      }
    }]);
    $('#cf-name', m.el).focus();
  }

  // ---- Checkout --------------------------------------------------------------------
  function openCheckout() {
    if (!S.cart.length || $('.modal-bg')) return;
    var st = { method: 'cash', customer: S.customer, dtype: 'percent', submitting: false };
    var gstOn = S.settings.gst_enabled;
    var m = modal('Checkout', '', { wide: true, sticky: true });
    var METHODS = [['cash', 'Cash'], ['card', 'Card'], ['upi', 'UPI'], ['khata', 'Khata']];

    m.body.innerHTML =
      '<div class="co-total"><small>Amount due</small><b id="co-total"></b><small id="co-sub"></small></div>' +
      '<div class="co-grid"><div class="co-left">' +
      '<div class="f"><span>Customer</span><div class="row"><button id="co-cust" class="ghost grow"></button><button id="co-cust-x" class="ghost sm" title="Remove customer">&times;</button></div></div>' +
      (gstOn ? '<label class="f">Customer GSTIN (optional, for B2B invoice)<input id="co-gstin" autocomplete="off" style="text-transform:uppercase"></label><p class="note" id="co-gnote"></p>' +
        '<label class="chk"><input type="checkbox" id="co-inter"> Inter-state sale (charge IGST)</label>' : '') +
      '<div class="f"><span>Extra discount</span><div class="row"><select id="co-dtype"><option value="percent">%</option><option value="fixed">' + esc(S.currency) + '</option></select><input id="co-dval" inputmode="decimal" placeholder="0"></div></div>' +
      '<label class="f">Note<input id="co-note" autocomplete="off"></label></div>' +
      '<div class="co-right"><div class="methods" id="co-methods">' + METHODS.map(function (x) { return '<button data-m="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div><div id="co-pay"></div></div></div>' +
      '<p class="err" id="co-err"></p>';

    var el = function (id) { return $('#' + id, m.el); };
    var numVal = function (id) { return parseFloat((el(id) && el(id).value) || '') || 0; };

    function manual() { return { type: el('co-dtype').value, value: numVal('co-dval') }; }

    function interState() {
      var g = gstOn ? el('co-gstin').value.trim().toUpperCase() : '';
      var mine = (S.settings.gstin || '');
      if (g && U.validGstin(g) && U.validGstin(mine)) return g.slice(0, 2) !== mine.slice(0, 2);
      return gstOn && !g && el('co-inter').checked;
    }

    function refresh() {
      var e = estimate(manual());
      el('co-total').textContent = money(e.total);
      el('co-sub').textContent = 'Subtotal ' + money(e.subtotal) + (e.discount ? ' - discount ' + money(e.discount) : '') + (gstOn ? ' - GST ' + money(e.tax) : '') + (S.coupon ? ' (coupon is finalised by the store)' : '');
      var ch = el('co-change'); if (ch) { var t = parseFloat(el('co-tend').value); ch.textContent = isNaN(t) ? '' : (t >= e.total ? 'Change due: ' + money(t - e.total) : 'Short by ' + money(e.total - t)); }
      var af = el('co-after'); if (af && st.customer) { af.textContent = 'Balance after this sale: ' + money(st.customer.balance + e.total - numVal('co-paid')); }
      if (gstOn) {
        var g = el('co-gstin').value.trim().toUpperCase();
        var note = el('co-gnote'), chk = el('co-inter');
        chk.disabled = !!g;
        if (!g) note.textContent = '';
        else if (!U.validGstin(g)) note.textContent = 'This is not a valid GSTIN.';
        else note.textContent = interState() ? 'Different state: IGST will be charged.' : 'Same state: CGST + SGST.';
        note.className = 'note' + (g && !U.validGstin(g) ? ' bad' : '');
      }
    }

    function drawCustomer() {
      var c = st.customer;
      el('co-cust').innerHTML = c ? '<b>' + esc(c.name) + '</b> <small>balance ' + money(c.balance) + '</small>' : 'Walk-in customer (tap to choose)';
      if (gstOn && c && c.gstin && !el('co-gstin').value) el('co-gstin').value = c.gstin;
      if (st.method === 'khata') drawPay();
    }

    function drawPay() {
      $$('#co-methods button', m.el).forEach(function (b) { b.classList.toggle('on', b.dataset.m === st.method); });
      var p = el('co-pay'), e = estimate(manual());
      if (st.method === 'cash') {
        var quick = [50, 100, 200, 500, 2000];
        p.innerHTML = '<label class="f">Cash received<input id="co-tend" inputmode="decimal" autocomplete="off"></label>' +
          '<div class="quick"><button data-q="exact">Exact</button>' + quick.map(function (q) { return '<button data-q="' + q + '">' + q + '</button>'; }).join('') + '</div><p class="change" id="co-change"></p>';
        var t = el('co-tend'); t.focus();
        t.oninput = refresh;
        t.onkeydown = function (ev) { if (ev.key === 'Enter') submit(); };
        p.querySelector('.quick').onclick = function (ev) {
          var b = ev.target.closest('[data-q]'); if (!b) return;
          t.value = b.dataset.q === 'exact' ? String(estimate(manual()).total) : b.dataset.q; refresh();
        };
      } else if (st.method === 'khata') {
        var c = st.customer;
        p.innerHTML = c ? '<p class="khinfo"><b>' + esc(c.name) + '</b><br>Current balance ' + money(c.balance) + (c.credit_limit > 0 ? ' &middot; limit ' + money(c.credit_limit) : '') + '</p>' +
          '<label class="f">Paid now (optional part-payment)<input id="co-paid" inputmode="decimal" autocomplete="off"></label><p class="change" id="co-after"></p>'
          : '<p class="err">Choose the khata customer on the left first.</p>';
        if (c) el('co-paid').oninput = refresh;
      } else {
        p.innerHTML = '<p class="muted pad">Take the ' + (st.method === 'card' ? 'card payment' : 'UPI payment') + ' on your terminal, then complete the sale.</p>';
      }
      refresh();
    }

    async function submit() {
      if (st.submitting) return;
      var err = el('co-err'); err.textContent = '';
      var e = estimate(manual());
      if (st.method === 'khata' && !st.customer) { err.textContent = 'Choose a khata customer first.'; return; }
      var g = gstOn ? el('co-gstin').value.trim().toUpperCase() : '';
      if (g && !U.validGstin(g)) { err.textContent = 'The customer GSTIN is not valid.'; return; }
      var tend = st.method === 'cash' && el('co-tend') && el('co-tend').value !== '' ? parseFloat(el('co-tend').value) : null;
      if (tend !== null && tend + 0.005 < e.total) { err.textContent = 'Cash received is less than the total.'; return; }
      var mn = manual();
      var body = {
        items: S.cart.map(function (l) { return { id: l.id, qty: l.qty }; }),
        payment_method: st.method, customer_id: st.customer ? st.customer.id : 0, customer_gstin: g,
        inter_state: gstOn && !g && el('co-inter').checked, coupon: S.coupon ? S.coupon.code : '',
        discount: mn.value > 0 ? mn : null, tendered: tend, paid_now: st.method === 'khata' ? numVal('co-paid') : 0, note: el('co-note').value.trim()
      };
      st.submitting = true;
      var btn = $('#co-go', m.el); busy(btn, true, 'Saving...');
      try {
        var res = await api('orders', { method: 'POST', body: body });
        m.sticky = false; m.close();
        saleDone(res.invoice);
      } catch (ex) {
        err.textContent = ex.message; st.submitting = false; busy(btn, false, 'Complete sale');
      }
    }

    m.actions([
      { label: 'Cancel', onClick: function () { if (!st.submitting) { m.sticky = false; m.close(); } } },
      { label: 'Complete sale', cls: 'primary', id: 'co-go', onClick: submit }
    ]);
    el('co-methods').onclick = function (e) { var b = e.target.closest('[data-m]'); if (b) { st.method = b.dataset.m; drawPay(); } };
    el('co-cust').onclick = function () { pickCustomer(function (c) { st.customer = c; drawCustomer(); }, false); };
    el('co-cust-x').onclick = function () { st.customer = null; drawCustomer(); };
    ['co-dtype', 'co-dval', 'co-gstin', 'co-inter'].forEach(function (id) { var x = el(id); if (x) { x.oninput = refresh; x.onchange = refresh; } });
    drawCustomer(); drawPay();
  }

  function saleDone(inv) {
    // optimistic stock update, then clear the sale
    S.cart.forEach(function (l) {
      var p = S.products.find(function (x) { return x.id === l.id; });
      if (p && p.manage_stock && p.stock !== null) { p.stock = Math.max(0, p.stock - l.qty); if (p.stock === 0 && !p.backorders) p.in_stock = false; }
    });
    S.cart = []; S.coupon = null; S.customer = null; saveCart(); renderTicket(); renderGrid();
    setTimeout(function () { syncChanges(false); }, 1500);

    var t = inv.totals, p = inv.payment;
    var m = modal('Sale complete', '<div class="done"><p class="big">' + money(t.total) + '</p><p>' + esc(inv.invoice_no) + ' &middot; order #' + esc(inv.order_number) + '</p>' +
      (inv.gst_enabled ? '<p class="muted">' + (inv.inter_state ? 'IGST ' + money(t.igst) : 'CGST ' + money(t.cgst) + ' + SGST ' + money(t.sgst)) + '</p>' : '') +
      (p.change != null ? '<p class="change">Change due: ' + money(p.change) + '</p>' : '') +
      (p.khata_balance != null ? '<p class="change">Khata balance: ' + money(p.khata_balance) + '</p>' : '') + '</div>', { sticky: true });
    m.actions([
      { label: 'Receipt', onClick: function () { printReceipt(inv); } },
      { label: inv.gst_enabled ? 'A4 tax invoice' : 'A4 invoice', onClick: function () { printInvoice(inv); } },
      { label: 'New sale', cls: 'primary', onClick: function () { m.sticky = false; m.close(); var q = $('#q'); if (q) q.focus(); } }
    ]);
  }

  // ---- Printing -----------------------------------------------------------------------
  function printHtml(html, page) {
    $('#print-root').innerHTML = html;
    var st = $('#page-style');
    if (!st) { st = document.createElement('style'); st.id = 'page-style'; document.head.appendChild(st); }
    st.textContent = '@page{' + page + '}';
    document.body.classList.add('printing');
    setTimeout(function () { window.print(); }, 80);
  }
  window.addEventListener('afterprint', function () { document.body.classList.remove('printing'); $('#print-root').innerHTML = ''; });

  function printReceipt(inv) {
    var m = function (n) { return inv.currency + U.num(n); };
    var t = inv.totals, p = inv.payment, st = inv.store, cu = inv.customer;
    var row = function (a, b, cls) { return '<div class="r ' + (cls || '') + '"><span>' + a + '</span><span>' + b + '</span></div>'; };
    var h = '<div class="rcpt"><h1>' + esc(st.name) + '</h1>';
    if (st.address) h += '<p class="c">' + esc(st.address).replace(/\n/g, '<br>') + '</p>';
    if (st.phone) h += '<p class="c">Ph: ' + esc(st.phone) + '</p>';
    if (inv.gst_enabled && st.gstin) h += '<p class="c"><b>GSTIN: ' + esc(st.gstin) + '</b></p>';
    h += '<p class="c"><b>' + (inv.gst_enabled ? 'TAX INVOICE' : 'RECEIPT') + '</b><br>' + esc(inv.invoice_no) + '<br>' + esc(inv.date) + '</p>';
    if (cu.name) h += '<p class="c">Customer: ' + esc(cu.name) + (cu.phone ? ' ' + esc(cu.phone) : '') + '</p>';
    if (cu.gstin) h += '<p class="c">Customer GSTIN: ' + esc(cu.gstin) + '</p>';
    h += '<hr>';
    inv.lines.forEach(function (l) {
      h += '<div class="it">' + esc(l.name) + '</div>' + row(l.qty + ' x ' + m(l.unit_price) + (inv.gst_enabled && l.hsn ? ' &nbsp;HSN ' + esc(l.hsn) : ''), m(l.subtotal));
    });
    h += '<hr>';
    if (t.discount > 0) h += row('Discount', '-' + m(t.discount));
    if (inv.gst_enabled) {
      h += row('Taxable value', m(t.taxable), 'sm');
      h += inv.inter_state ? row('IGST', m(t.igst), 'sm') : row('CGST', m(t.cgst), 'sm') + row('SGST', m(t.sgst), 'sm');
    }
    h += row('TOTAL', m(t.total), 'tot') + row('Paid by', esc(p.title));
    if (p.tendered != null) h += row('Received', m(p.tendered)) + row('Change', m(p.change || 0));
    if (p.paid_now) h += row('Paid now', m(p.paid_now));
    if (p.khata_balance != null) h += row('Khata balance due', m(p.khata_balance), 'tot');
    h += '<p class="c foot">' + esc(inv.footer || '') + '</p></div>';
    printHtml(h, 'size:80mm auto;margin:3mm');
  }

  function printInvoice(inv) {
    var m = function (n) { return U.num(n); };
    var t = inv.totals, p = inv.payment, st = inv.store, cu = inv.customer, g = inv.gst_enabled;
    var h = '<div class="a4"><div class="hd"><div><h1>' + esc(st.name) + '</h1>' +
      (st.address ? '<div>' + esc(st.address).replace(/\n/g, '<br>') + '</div>' : '') + (st.phone ? '<div>Phone: ' + esc(st.phone) + '</div>' : '') +
      (g && st.gstin ? '<div><b>GSTIN: ' + esc(st.gstin) + '</b>' + (st.state ? ' (' + esc(st.state) + ')' : '') + '</div>' : '') + '</div>' +
      '<div class="rt"><h2>' + (g ? 'TAX INVOICE' : 'INVOICE') + '</h2><div>Invoice no: <b>' + esc(inv.invoice_no) + '</b></div><div>Date: ' + esc(inv.date) + '</div><div>Payment: ' + esc(p.title) + '</div></div></div>' +
      '<div class="bill"><small>Bill to</small><div><b>' + esc(cu.name || 'Walk-in customer') + '</b></div>' + (cu.phone ? '<div>Phone: ' + esc(cu.phone) + '</div>' : '') +
      (cu.address ? '<div>' + esc(cu.address) + '</div>' : '') + (cu.gstin ? '<div>GSTIN: ' + esc(cu.gstin) + (cu.state ? ' (' + esc(cu.state) + ')' : '') + '</div>' : '') +
      (g ? '<div class="supply">' + (inv.inter_state ? 'Inter-state supply (IGST)' : 'Intra-state supply (CGST + SGST)') + '</div>' : '') + '</div>';
    h += '<table><thead><tr><th>#</th><th class="l">Description</th>' + (g ? '<th>HSN</th>' : '') + '<th>Qty</th><th>Rate</th>' +
      (g ? '<th>Taxable</th><th>GST %</th>' + (inv.inter_state ? '<th>IGST</th>' : '<th>CGST</th><th>SGST</th>') : '') + '<th>Amount</th></tr></thead><tbody>';
    inv.lines.forEach(function (l, i) {
      h += '<tr><td>' + (i + 1) + '</td><td class="l">' + esc(l.name) + '</td>' + (g ? '<td>' + esc(l.hsn || '') + '</td>' : '') + '<td>' + l.qty + '</td><td>' + m(l.unit_price) + '</td>' +
        (g ? '<td>' + m(l.taxable) + '</td><td>' + l.rate + '</td>' + (inv.inter_state ? '<td>' + m(l.igst) + '</td>' : '<td>' + m(l.cgst) + '</td><td>' + m(l.sgst) + '</td>') : '') + '<td>' + m(l.gross) + '</td></tr>';
    });
    h += '</tbody></table><div class="ft"><div class="words"><small>Amount in words</small><div>' + esc(U.amountInWords(t.total)) + '</div>' +
      '<p class="muted">' + esc(inv.footer || '') + '</p>' + (g ? '<p class="muted sm">Computer generated invoice.' + (inv.price_mode === 'inclusive' ? ' Prices are inclusive of GST.' : '') + '</p>' : '') + '</div><table class="tot">' +
      (g ? '<tr><td>Taxable value</td><td>' + m(t.taxable) + '</td></tr>' + (inv.inter_state ? '<tr><td>IGST</td><td>' + m(t.igst) + '</td></tr>' : '<tr><td>CGST</td><td>' + m(t.cgst) + '</td></tr><tr><td>SGST</td><td>' + m(t.sgst) + '</td></tr>') : '') +
      (t.discount > 0 ? '<tr><td>Discount (already applied)</td><td>' + m(t.discount) + '</td></tr>' : '') +
      '<tr class="gt"><td>Grand total</td><td>' + inv.currency + m(t.total) + '</td></tr>' +
      (p.paid_now ? '<tr><td>Paid now</td><td>' + m(p.paid_now) + '</td></tr>' : '') + (p.khata_balance != null ? '<tr><td>Khata balance</td><td>' + m(p.khata_balance) + '</td></tr>' : '') +
      '</table></div><div class="sign">Authorised signatory</div></div>';
    printHtml(h, 'size:A4;margin:12mm');
  }

  function printStatement(c, entries) {
    var run = 0;
    var rows = entries.map(function (e) {
      run += e.amount;
      return '<tr><td>' + esc(e.entry_date.slice(0, 10)) + '</td><td class="l">' + esc((e.type === 'sale' ? 'Credit sale' : (e.type === 'payment' ? 'Payment received' : 'Adjustment')) + (e.reference ? ' - ' + e.reference : '') + (e.mode ? ' (' + e.mode + ')' : '') + (e.note ? ' - ' + e.note : '')) + '</td>' +
        '<td>' + (e.amount > 0 ? U.num(e.amount) : '') + '</td><td>' + (e.amount < 0 ? U.num(-e.amount) : '') + '</td><td>' + U.num(run) + '</td></tr>';
    }).join('');
    printHtml('<div class="a4"><h1>' + esc(S.settings.store_name) + '</h1><h2>Khata statement</h2><p><b>' + esc(c.name) + '</b>' + (c.phone ? '<br>Phone: ' + esc(c.phone) : '') + (c.gstin ? '<br>GSTIN: ' + esc(c.gstin) : '') + '<br>As on ' + new Date().toLocaleDateString('en-IN') + '</p>' +
      '<table><thead><tr><th>Date</th><th class="l">Details</th><th>Debit (sale)</th><th>Credit (paid)</th><th>Balance</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p class="gt2">' + (run > 0 ? 'Balance due: ' + money(run) : (run < 0 ? 'Advance with us: ' + money(-run) : 'No balance due')) + '</p></div>', 'size:A4;margin:12mm');
  }

  // ---- CSV ------------------------------------------------------------------------------
  function downloadCsv(name, rows) {
    var csv = rows.map(function (r) { return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // ---- Inventory view ----------------------------------------------------------------------
  var INV = { items: [], loading: false, q: '', filter: 'all', updated: null, error: '' };

  function stockState(p) {
    if (p.type === 'variable') return 'var';
    if (!p.in_stock || (p.manage_stock && p.stock <= 0)) return 'out';
    if (p.manage_stock && p.stock <= S.settings.low_stock) return 'low';
    return 'ok';
  }

  function viewInventory() {
    $('#main').innerHTML = '<div class="page"><div class="stats" id="inv-stats"></div><div class="bar"><input id="iq" type="search" placeholder="Search name or SKU" value="' + esc(INV.q) + '">' +
      '<div class="seg" id="ifilter">' + [['all', 'All'], ['low', 'Low'], ['out', 'Out']].map(function (f) { return '<button data-f="' + f[0] + '" class="' + (INV.filter === f[0] ? 'on' : '') + '">' + f[1] + '</button>'; }).join('') + '</div>' +
      '<button id="inv-reload" class="ghost">Refresh</button></div><div class="tablewrap" id="inv-table"></div></div>';
    $('#iq').oninput = function () { INV.q = this.value; renderInventory(); };
    $('#ifilter').onclick = function (e) { var b = e.target.closest('[data-f]'); if (!b) return; INV.filter = b.dataset.f; $$('#ifilter button').forEach(function (x) { x.classList.toggle('on', x === b); }); renderInventory(); };
    $('#inv-reload').onclick = function () { loadInventory(false); };
    renderInventory();
    loadInventory(!!INV.items.length);
  }

  async function loadInventory(silent) {
    if (INV.loading) return;
    INV.loading = true; INV.error = '';
    if (!silent) renderInventory();
    try {
      var all = [], page = 1, pages = 1;
      do {
        var r = await api('products', { params: { page: page, per_page: 100 } });
        all = all.concat(r.items); pages = r.total_pages; page++;
      } while (page <= pages && page <= 30);
      INV.items = all; INV.updated = new Date();
    } catch (e) { INV.error = e.message; }
    INV.loading = false;
    if (S.view === 'inventory') renderInventory();
  }

  function renderInventory() {
    var stats = $('#inv-stats'), tbl = $('#inv-table'); if (!stats || !tbl) return;
    var low = 0, out = 0, value = 0;
    INV.items.forEach(function (p) { var s = stockState(p); if (s === 'low') low++; if (s === 'out') out++; if (p.manage_stock && p.stock > 0) value += p.stock * p.price; });
    stats.innerHTML = [['Products', INV.items.length], ['Low stock (\u2264 ' + S.settings.low_stock + ')', low, 'warn'], ['Out of stock', out, 'bad'], ['Stock value', money(value)]]
      .map(function (s) { return '<div class="stat ' + (s[2] || '') + '"><small>' + s[0] + '</small><b>' + s[1] + '</b></div>'; }).join('') +
      '<div class="stat grow"><small>' + (INV.loading ? 'Updating...' : (INV.updated ? 'Updated ' + INV.updated.toLocaleTimeString() : '')) + '</small></div>';
    var q = INV.q.trim().toLowerCase();
    var list = INV.items.filter(function (p) {
      if (q && p.name.toLowerCase().indexOf(q) < 0 && (p.sku || '').toLowerCase().indexOf(q) < 0) return false;
      var s = stockState(p);
      return INV.filter === 'all' || (INV.filter === 'low' && s === 'low') || (INV.filter === 'out' && s === 'out');
    });
    if (INV.error) { tbl.innerHTML = '<div class="empty">' + esc(INV.error) + '</div>'; return; }
    tbl.innerHTML = '<table class="grid-t"><thead><tr><th class="l">Product</th><th>SKU</th><th>HSN</th><th>GST</th><th>Price</th><th>Stock</th><th></th></tr></thead><tbody>' +
      list.map(function (p) {
        var s = stockState(p);
        var label = s === 'var' ? 'Variable' : (s === 'out' ? 'Out of stock' : (p.manage_stock ? p.stock + ' in stock' : 'In stock'));
        return '<tr><td class="l">' + esc(p.name) + '</td><td>' + esc(p.sku) + '</td><td>' + esc(p.hsn) + '</td><td>' + p.gst_rate + '%</td><td>' + (p.type === 'variable' ? '-' : money(p.price)) + '</td>' +
          '<td><span class="chip ' + s + '">' + label + '</span></td><td>' +
          (S.canManage ? (p.type === 'variable' ? '<button class="ghost sm" data-var="' + p.id + '">Variations</button>' : '<button class="ghost sm" data-adj="' + p.id + '">Adjust</button>') : '') + '</td></tr>';
      }).join('') + '</tbody></table>' + (list.length ? '' : '<div class="empty">Nothing to show.</div>');
    tbl.onclick = function (e) {
      var a = e.target.closest('[data-adj]'), v = e.target.closest('[data-var]');
      if (a) adjustStock(INV.items.find(function (x) { return String(x.id) === a.dataset.adj; }));
      if (v) showVariationStock(INV.items.find(function (x) { return String(x.id) === v.dataset.var; }));
    };
  }

  function adjustStock(p, done) {
    var m = modal('Set stock: ' + p.name, (p.manage_stock ? '' : '<p class="muted">Stock tracking is off for this product. Saving turns it on.</p>') +
      '<div class="stepper"><button id="s-" class="ghost">&minus;</button><input id="sq" inputmode="numeric" value="' + (p.stock == null ? 0 : p.stock) + '"><button id="s+" class="ghost">+</button></div><p class="err" id="serr"></p>');
    var inp = $('#sq', m.el);
    $('#s-', m.el).onclick = function () { inp.value = (parseInt(inp.value, 10) || 0) - 1; };
    $('#s+', m.el).onclick = function () { inp.value = (parseInt(inp.value, 10) || 0) + 1; };
    async function save() {
      var btn = $('#ssave', m.el); busy(btn, true);
      try {
        var u = await api('stock/' + p.id, { method: 'POST', body: { qty: parseInt(inp.value, 10) || 0 } });
        [INV.items, S.products].forEach(function (arr) { var i = arr.findIndex(function (x) { return x.id === u.id; }); if (i >= 0) arr[i] = u; });
        m.close(); renderInventory(); if (done) done(u); toast('Stock updated');
      } catch (e) { $('#serr', m.el).textContent = e.message; busy(btn, false); }
    }
    m.actions([{ label: 'Cancel', onClick: m.close }, { label: 'Save', cls: 'primary', id: 'ssave', onClick: save }]);
    inp.onkeydown = function (e) { if (e.key === 'Enter') save(); };
    inp.focus(); inp.select();
  }

  async function showVariationStock(parent) {
    try {
      var vars = await api('products/' + parent.id + '/variations');
      var m = modal(parent.name, '<div class="vlist" id="vs"></div>');
      var draw = function () {
        $('#vs', m.el).innerHTML = vars.map(function (v) {
          return '<div class="vrow2"><span class="grow">' + esc(v.name.replace(parent.name + ' - ', '')) + '<small>' + esc(v.sku || '') + '</small></span><b>' + (v.manage_stock ? v.stock : '-') + '</b><button class="ghost sm" data-v="' + v.id + '">Adjust</button></div>';
        }).join('');
      };
      draw();
      m.actions([{ label: 'Close', onClick: m.close }]);
      m.body.onclick = function (e) {
        var b = e.target.closest('[data-v]'); if (!b) return;
        var v = vars.find(function (x) { return String(x.id) === b.dataset.v; });
        adjustStock(v, function (u) { vars[vars.findIndex(function (x) { return x.id === u.id; })] = u; draw(); });
      };
    } catch (e) { toast(e.message, true); }
  }

  // ---- Khata view ---------------------------------------------------------------------------
  var K = { items: [], outstanding: 0, q: '', sel: null, data: null };

  function viewKhata() {
    $('#main').innerHTML = '<div class="khata"><section class="klist"><div class="owe"><small>Total outstanding</small><b id="k-out"></b></div>' +
      '<div class="searchrow"><input id="kq" type="search" placeholder="Search customer" value="' + esc(K.q) + '"><button id="k-new" class="primary">New</button></div>' +
      '<div id="k-items" class="vlist tall"></div>' + (S.canManage ? '<button id="k-csv" class="ghost sm">Export all entries (CSV)</button>' : '') + '</section><section class="kdetail" id="kdetail"><div class="empty">Select a customer to see the ledger.</div></section></div>';
    var timer;
    $('#kq').oninput = function () { var v = this.value; clearTimeout(timer); timer = setTimeout(function () { K.q = v.trim(); loadKhata(); }, 250); };
    $('#k-new').onclick = function () { customerForm(null, function (c) { K.sel = c.id; loadKhata(); }); };
    $('#k-items').onclick = function (e) { var b = e.target.closest('[data-cid]'); if (b) { K.sel = parseInt(b.dataset.cid, 10); renderKhataList(); loadLedger(); } };
    var csv = $('#k-csv');
    if (csv) csv.onclick = async function () {
      try {
        var rows = await api('khata/export');
        downloadCsv('khata_export.csv', [['Customer', 'Phone', 'Date', 'Type', 'Reference', 'Mode', 'Amount', 'Note']].concat(rows.map(function (r) { return [r.customer_name, r.customer_phone, r.entry_date, r.type, r.reference, r.mode, r.amount, r.note]; })));
      } catch (e) { toast(e.message, true); }
    };
    loadKhata();
  }

  async function loadKhata() {
    try {
      var r = await api('khata/customers', { params: { search: K.q } });
      K.items = r.items; K.outstanding = r.outstanding;
      renderKhataList();
      if (K.sel) loadLedger();
    } catch (e) { toast(e.message, true); }
  }

  function renderKhataList() {
    var out = $('#k-out'); if (!out) return;
    out.textContent = money(K.outstanding);
    $('#k-items').innerHTML = K.items.map(function (c) {
      return '<button class="vrow' + (c.id === K.sel ? ' sel' : '') + '" data-cid="' + c.id + '"><span>' + esc(c.name) + '<small>' + esc(c.phone || '-') + '</small></span><b class="' + (c.balance > 0 ? 'due' : 'ok') + '">' + (c.balance ? money(Math.abs(c.balance)) + (c.balance < 0 ? ' adv' : '') : 'Clear') + '</b></button>';
    }).join('') || '<p class="empty">No customers yet.</p>';
  }

  async function loadLedger() {
    try { K.data = await api('khata/customers/' + K.sel + '/ledger'); renderLedger(); } catch (e) { toast(e.message, true); }
  }

  function renderLedger() {
    var d = K.data, el = $('#kdetail'); if (!d || !el) return;
    var c = d.customer, run = 0;
    var rows = d.entries.map(function (e) { run += e.amount; return { e: e, bal: run }; }).reverse();
    el.innerHTML = '<div class="khead"><div><h2>' + esc(c.name) + '</h2><div class="muted">' + esc(c.phone || '') + (c.gstin ? ' &middot; GSTIN ' + esc(c.gstin) : '') + (c.credit_limit > 0 ? ' &middot; limit ' + money(c.credit_limit) : '') + '</div></div>' +
      '<div class="kbal"><small>' + (c.balance >= 0 ? 'Balance due' : 'Advance') + '</small><b class="' + (c.balance > 0 ? 'due' : 'ok') + '">' + money(Math.abs(c.balance)) + '</b></div></div>' +
      '<div class="kbtns"><button class="primary" id="k-pay">Receive payment</button><button class="ghost" id="k-edit">Edit</button><button class="ghost" id="k-print">Print statement</button></div>' +
      '<div class="tablewrap"><table class="grid-t"><thead><tr><th class="l">Date</th><th class="l">Details</th><th>Amount</th><th>Balance</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var e = r.e, sale = e.amount > 0;
        return '<tr><td class="l">' + esc(e.entry_date.slice(0, 16)) + '</td><td class="l">' + (e.type === 'sale' ? 'Credit sale' : (e.type === 'payment' ? 'Payment received' : 'Adjustment')) + esc((e.reference ? ' ' + e.reference : '') + (e.mode ? ' (' + e.mode + ')' : '') + (e.note ? ' - ' + e.note : '')) +
          '</td><td class="' + (sale ? 'due' : 'ok') + '">' + (sale ? '+' : '-') + money(Math.abs(e.amount)) + '</td><td>' + money(r.bal) + '</td></tr>';
      }).join('') + '</tbody></table>' + (rows.length ? '' : '<div class="empty">No transactions yet.</div>') + '</div>';
    $('#k-pay').onclick = function () { paymentForm(c); };
    $('#k-edit').onclick = function () { customerForm(c, function () { loadKhata(); }); };
    $('#k-print').onclick = function () { printStatement(c, d.entries); };
  }

  function paymentForm(c) {
    var m = modal('Payment from ' + c.name, '<p class="khinfo">Balance due: <b>' + money(c.balance) + '</b></p>' +
      '<label class="f">Amount received<input id="pa" inputmode="decimal" autocomplete="off"></label>' +
      (c.balance > 0 ? '<div class="quick"><button id="pfull">Full balance</button></div>' : '') +
      '<div class="f"><span>Mode</span><div class="seg" id="pmode">' + ['cash', 'upi', 'card', 'bank'].map(function (x, i) { return '<button data-md="' + x + '" class="' + (i === 0 ? 'on' : '') + '">' + x.toUpperCase() + '</button>'; }).join('') + '</div></div>' +
      '<label class="f">Note<input id="pn" autocomplete="off"></label><p class="err" id="perr"></p>');
    var mode = 'cash';
    $('#pmode', m.el).onclick = function (e) { var b = e.target.closest('[data-md]'); if (!b) return; mode = b.dataset.md; $$('#pmode button', m.el).forEach(function (x) { x.classList.toggle('on', x === b); }); };
    var full = $('#pfull', m.el); if (full) full.onclick = function () { $('#pa', m.el).value = c.balance.toFixed(2); };
    async function save() {
      var amt = parseFloat($('#pa', m.el).value);
      if (!(amt > 0)) { $('#perr', m.el).textContent = 'Enter an amount.'; return; }
      var btn = $('#psave', m.el); busy(btn, true);
      try {
        K.data = await api('khata/customers/' + c.id + '/payment', { method: 'POST', body: { amount: amt, mode: mode, note: $('#pn', m.el).value.trim() } });
        m.close(); toast('Payment recorded'); loadKhata();
      } catch (e) { $('#perr', m.el).textContent = e.message; busy(btn, false); }
    }
    m.actions([{ label: 'Cancel', onClick: m.close }, { label: 'Record payment', cls: 'primary', id: 'psave', onClick: save }]);
    $('#pa', m.el).onkeydown = function (e) { if (e.key === 'Enter') save(); };
    $('#pa', m.el).focus();
  }

  // ---- Sales (recent) ---------------------------------------------------------------------------
  async function viewSales() {
    $('#main').innerHTML = '<div class="page"><h2 class="ph">Recent POS sales</h2><div class="tablewrap" id="sales"><div class="empty">Loading...</div></div></div>';
    try {
      var rows = await api('orders/recent');
      $('#sales').innerHTML = '<table class="grid-t"><thead><tr><th class="l">Invoice</th><th class="l">Date</th><th class="l">Customer</th><th>Payment</th><th>Total</th><th></th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr><td class="l">' + esc(r.invoice_no || ('#' + r.number)) + '</td><td class="l">' + esc(r.date) + '</td><td class="l">' + esc(r.customer || '-') + '</td><td>' + esc(r.payment) + '</td><td>' + money(r.total) + '</td>' +
            '<td><button class="ghost sm" data-r="' + r.id + '">Receipt</button> <button class="ghost sm" data-a="' + r.id + '">A4</button></td></tr>';
        }).join('') + '</tbody></table>' + (rows.length ? '' : '<div class="empty">No POS sales yet.</div>');
      $('#sales').onclick = async function (e) {
        var b = e.target.closest('[data-r],[data-a]'); if (!b) return;
        try { var inv = await api('orders/' + (b.dataset.r || b.dataset.a) + '/invoice'); if (b.dataset.r) printReceipt(inv); else printInvoice(inv); } catch (ex) { toast(ex.message, true); }
      };
    } catch (e) { $('#sales').innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }

  // ---- GST report ---------------------------------------------------------------------------------
  function viewReports() {
    var d = new Date(), pad = function (n) { return String(n).padStart(2, '0'); };
    var today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    var first = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01';
    $('#main').innerHTML = '<div class="page"><h2 class="ph">GST report</h2><div class="bar"><label>From <input type="date" id="rf" value="' + first + '"></label><label>To <input type="date" id="rt" value="' + today + '"></label>' +
      '<button id="rgo" class="primary">Show</button><button id="rcsv" class="ghost">Export CSV</button></div><div id="rout" class="tablewrap"></div></div>';
    var last = null;
    async function run() {
      $('#rout').innerHTML = '<div class="empty">Loading...</div>';
      try {
        var r = last = await api('reports/gst', { params: { from: $('#rf').value, to: $('#rt').value } });
        var tot = { taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
        r.summary.forEach(function (x) { Object.keys(tot).forEach(function (k) { tot[k] += x[k]; }); });
        $('#rout').innerHTML = '<p class="muted">' + r.invoices + ' completed POS invoices &middot; sales ' + money(r.sales) + '</p>' +
          '<table class="grid-t"><thead><tr><th class="l">GST rate</th><th>Taxable value</th><th>CGST</th><th>SGST</th><th>IGST</th><th>Invoice value</th></tr></thead><tbody>' +
          r.summary.map(function (x) { return '<tr><td class="l">' + x.rate + '%</td><td>' + money(x.taxable) + '</td><td>' + money(x.cgst) + '</td><td>' + money(x.sgst) + '</td><td>' + money(x.igst) + '</td><td>' + money(x.total) + '</td></tr>'; }).join('') +
          '<tr class="tr-total"><td class="l">Total</td><td>' + money(tot.taxable) + '</td><td>' + money(tot.cgst) + '</td><td>' + money(tot.sgst) + '</td><td>' + money(tot.igst) + '</td><td>' + money(tot.total) + '</td></tr></tbody></table>' +
          '<h3 class="ph2">B2B invoices (customer GSTIN given)</h3><table class="grid-t"><thead><tr><th class="l">Invoice</th><th class="l">Date</th><th class="l">GSTIN</th><th class="l">Customer</th><th>Taxable</th><th>Tax</th><th>Total</th></tr></thead><tbody>' +
          r.b2b.map(function (x) { return '<tr><td class="l">' + esc(x.invoice_no) + '</td><td class="l">' + esc(x.date) + '</td><td class="l">' + esc(x.gstin) + '</td><td class="l">' + esc(x.name) + '</td><td>' + money(x.taxable) + '</td><td>' + money(x.tax) + '</td><td>' + money(x.total) + '</td></tr>'; }).join('') +
          '</tbody></table>' + (r.b2b.length ? '' : '<div class="empty">None in this period.</div>') +
          '<p class="muted sm">Based on completed POS orders only. Refunds made in WooCommerce are not netted off here. Check with your accountant before filing.</p>';
      } catch (e) { $('#rout').innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
    }
    $('#rgo').onclick = run;
    $('#rcsv').onclick = function () {
      if (!last) return;
      downloadCsv('gst_summary_' + last.from + '_' + last.to + '.csv', [['GST rate', 'Taxable', 'CGST', 'SGST', 'IGST', 'Invoice value']].concat(last.summary.map(function (x) { return [x.rate, x.taxable, x.cgst, x.sgst, x.igst, x.total]; })));
    };
    run();
  }

  // ---- Keyboard + boot -------------------------------------------------------------------------------
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      var all = $$('.modal-bg');
      if (all.length) { var m = all[all.length - 1].__m; if (m && !m.sticky) m.close(); }
      return;
    }
    if (e.key === 'F2') { e.preventDefault(); if (S.view !== 'sell') go('sell'); var q = $('#q'); if (q) q.focus(); }
    if (e.key === 'F9') { e.preventDefault(); if (S.view === 'sell') openCheckout(); }
  });

  async function boot() {
    $('#app').innerHTML = '<div class="boot">Loading POS...</div>';
    try {
      var b = await api('bootstrap');
      S.settings = b.settings; S.currency = b.currency; S.canManage = b.can_manage; S.user = b.user; S.categories = b.categories;
    } catch (e) {
      $('#app').innerHTML = '<div class="boot bad">Could not start the POS: ' + esc(e.message) + '</div>';
      return;
    }
    S.held = lsGet('wcpg_held', []);
    var sc = lsGet('wcpg_cart', null);
    if (sc) { S.cart = sc.cart || []; S.coupon = sc.coupon || null; S.customer = sc.customer || null; }
    renderShell();
    go('sell');
    loadProducts(true);
    setInterval(function () { syncChanges(false); }, Math.max(10, S.settings.sync_seconds) * 1000);
    setInterval(refreshNonce, 6 * 3600 * 1000);
  }

  boot();
})();
