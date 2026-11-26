=== WC POS GST ===
Contributors: yourwordpressusername
Tags: pos, point of sale, woocommerce, gst, invoice
Requires at least: 6.0
Tested up to: 6.8
Requires PHP: 7.4
Requires Plugins: woocommerce
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Point of sale for WooCommerce with GST tax invoices (CGST/SGST/IGST), a shared customer khata (credit ledger), live inventory sync and barcode scanning.

== Description ==

WC POS GST turns any browser into a counter billing screen for your WooCommerce store. It is built for Indian retail: GST-ready invoices, credit sales on "khata", and fast barcode billing.

Open the POS at `https://your-site.com/?wcpg_pos=1` (or use the "Open POS" link in the admin bar) and start selling. Nothing to install on the counter PC.

**Selling**

* Product grid with search, category filters and images
* Barcode scanner support (scanner types the SKU and presses Enter)
* Variable products, WooCommerce coupons and an extra percent or fixed discount
* Hold and recall sales, keyboard shortcuts (F2 search, F9 checkout)
* Payment by cash (with change calculation), card, UPI or khata
* Every sale becomes a completed WooCommerce order, so stock reduces automatically

**GST billing**

* Prices can be GST-inclusive (MRP style) or exclusive
* CGST + SGST for same-state sales, IGST for inter-state sales (detected from the GSTINs, or set manually)
* GST rate and HSN code per product (General tab), with fallback to tax class names like "GST 18" and a default rate
* Consecutive invoice numbers per financial year, for example `INV/26-27/00001`
* 80 mm thermal receipt and A4 tax invoice with HSN, taxable value, tax columns and amount in words
* GST summary report by rate and a B2B invoice list, with CSV export

**Customer khata (credit ledger)**

* Customers with phone, GSTIN and credit limit
* Credit sales with optional part-payment at the counter
* Receive payments later by cash, UPI, card or bank
* Printable statements and CSV export
* Stored in your WordPress database, so every terminal sees the same balances

**Live inventory**

* Terminals poll for changed products every 30 seconds (configurable), including stock reduced by website orders
* Inventory screen with low-stock and out-of-stock filters, stock value, and quick stock adjustment (including variations)

**Roles**

* Administrators and shop managers can use everything
* The "POS Cashier" role can sell and take khata payments, but cannot change settings, stock or view reports

= Good to know =

* WooCommerce's own tax calculation is switched off for POS orders. GST is calculated by this plugin and saved with each order. WooCommerce's built-in tax reports will therefore not include POS sales; use the GST report in the POS.
* The GST report does not net off refunds made in WooCommerce. Cancelling or refunding a khata sale in WooCommerce does not change the khata ledger.
* This plugin is a billing aid, not a filing tool. Please have your accountant verify GST rates, HSN codes and invoice series.

== Installation ==

1. Make sure WooCommerce is installed and active.
2. Upload the plugin through Plugins > Add New > Upload Plugin, then activate it.
3. Go to POS > Settings and enter your store name, address, GSTIN and GST preferences.
4. Open the POS at `https://your-site.com/?wcpg_pos=1` and bookmark it on the counter PC.
5. Optional: add cashiers (Users > Add New, role "POS Cashier") and set GST % and HSN on your products.

== Frequently Asked Questions ==

= Does it work without GST? =

Yes. Untick "Enable GST invoices" in POS > Settings and the POS prints plain receipts and invoices.

= Do I need special hardware? =

No. Any browser works. A USB barcode scanner that acts like a keyboard works out of the box. Receipts print through the browser print dialog, so a thermal printer installed in the operating system works (80 mm paper).

= Where is the khata data stored? =

In two custom database tables (`wp_wcpg_customers` and `wp_wcpg_entries`). They are kept if you deactivate or delete the plugin.

= How does the live inventory work? =

WooCommerce cannot push changes to the browser, so each POS terminal asks the server for products changed since its last check, every 30 seconds by default.

= Why are WooCommerce tax reports empty for POS sales? =

POS orders skip WooCommerce's tax engine so the GST invoice always matches the order total. Use the GST report inside the POS instead.

= Can cashiers see reports or change stock? =

No. Those need the WooCommerce "manage_woocommerce" capability (administrators and shop managers).

= Does the plugin send data to any external service? =

No. It makes no external requests and loads no external fonts, scripts or images.

== Screenshots ==

1. Sell screen with product grid and receipt-style cart
2. Checkout with cash, card, UPI and khata
3. A4 GST tax invoice
4. Customer khata ledger
5. Inventory screen with low-stock filter
6. GST report

== Changelog ==

= 1.0.0 =
* First release: POS screen, GST invoices, khata ledger, live inventory sync, GST report.

== Upgrade Notice ==

= 1.0.0 =
First release.

== Privacy ==

This plugin stores the customer details you enter for khata customers (name, phone, address, GSTIN) and their ledger entries in your site's database. POS orders store the invoice details (including the customer GSTIN, if entered) as order meta. No data is sent to third parties.
