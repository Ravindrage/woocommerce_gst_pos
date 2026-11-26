/* Pure helpers (no DOM) - also loadable from Node for tests. */
(function (root) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function num(n, d) {
    d = d == null ? 2 : d;
    return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  var ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
    'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  var TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function two(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''); }
  function three(n) {
    var h = Math.floor(n / 100), r = n % 100;
    return [h ? ONES[h] + ' Hundred' : '', r ? two(r) : ''].filter(Boolean).join(' ');
  }
  function intWords(n) {
    if (n === 0) return 'Zero';
    var crore = Math.floor(n / 10000000), lakh = Math.floor(n / 100000) % 100,
      th = Math.floor(n / 1000) % 100, rest = n % 1000;
    return [crore ? intWords(crore) + ' Crore' : '', lakh ? two(lakh) + ' Lakh' : '',
      th ? two(th) + ' Thousand' : '', rest ? three(rest) : ''].filter(Boolean).join(' ');
  }
  function amountInWords(amount) {
    var rupees = Math.floor(amount + 1e-9);
    var paise = Math.round((amount - rupees) * 100);
    if (paise === 100) { rupees += 1; paise = 0; }
    var r = 'Rupees ' + intWords(rupees);
    return paise ? r + ' and ' + two(paise) + ' Paise Only' : r + ' Only';
  }

  function r2(v) { return Math.round(v * 100) / 100; }

  /**
   * Client-side GST estimate (the server is authoritative).
   * lines: [{amount, rate}] where amount = qty * unit price.
   * mode: 'inclusive' | 'exclusive'. Discount is spread pro-rata.
   */
  function gstEstimate(lines, discount, mode) {
    var sub = lines.reduce(function (s, l) { return s + l.amount; }, 0);
    var out = { taxable: 0, tax: 0, gross: 0 };
    lines.forEach(function (l) {
      var net = l.amount - (sub > 0 ? discount * l.amount / sub : 0);
      var taxable, tax, gross;
      if (mode === 'exclusive') {
        taxable = r2(net); tax = r2(taxable * l.rate / 100); gross = r2(taxable + tax);
      } else {
        gross = r2(net); taxable = r2(gross / (1 + l.rate / 100)); tax = r2(gross - taxable);
      }
      out.taxable += taxable; out.tax += tax; out.gross += gross;
    });
    out.taxable = r2(out.taxable); out.tax = r2(out.tax); out.gross = r2(out.gross);
    return out;
  }

  function validGstin(g) {
    return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(g || '').trim().toUpperCase());
  }

  root.WCPGUtil = { esc: esc, num: num, amountInWords: amountInWords, gstEstimate: gstEstimate, validGstin: validGstin, r2: r2 };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.WCPGUtil;
})(typeof window !== 'undefined' ? window : globalThis);
