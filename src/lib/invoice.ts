// A simple, clean invoice, used for the printable copy (dashboard) and the emailed copy (server).
export interface InvoiceLine { description: string; amount: number }
export interface InvoiceData {
  number: string; date: string; due: string;
  from: { business: string; name: string; email: string; phone: string; address: string; vat?: string; logo?: string };
  to: { name: string; company?: string; email: string };
  lines: InvoiceLine[]; payment: string; payLink?: string; note?: string;
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const gbp = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ukDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export function invoiceHtml(d: InvoiceData, standalone = true) {
  const total = d.lines.reduce((t, l) => t + l.amount, 0);
  // Site branding: navy band with the amber rule, the clerk's own logo and details beneath.
  const body = `<div style="font-family:Arial,Helvetica,sans-serif;color:#13294b;max-width:720px;margin:0 auto;background:#fff;border:1px solid #dbe4ee;border-radius:14px;overflow:hidden">
  <table role="presentation" style="width:100%;border-collapse:collapse;background:#123459;color:#fff;border-bottom:4px solid #f2a024"><tr>
    <td style="padding:18px 28px;vertical-align:middle"><img src="https://propertyinventorydirect.co.uk/brand/invoice-logo.png" alt="Property Inventory Direct" width="234" height="36" style="display:block;height:36px;width:234px;max-width:100%;border:0"></td>
    <td style="padding:18px 28px;vertical-align:middle;text-align:right;line-height:1.25;white-space:nowrap"><div style="font-size:20px;font-weight:800;letter-spacing:.04em">INVOICE</div><div style="font-size:13px;opacity:.85">${esc(d.number)}</div></td></tr></table>
  <div style="padding:26px 28px 28px">
  <table role="presentation" style="width:100%;border-collapse:collapse"><tr>
    <td style="vertical-align:top">${d.from.logo ? `<img src="${esc(d.from.logo)}" alt="" style="height:64px;width:auto;max-width:200px;border-radius:8px;display:block;margin:0 0 10px">` : ''}<div style="font-size:22px;font-weight:700">${esc(d.from.business)}</div>
      <div style="font-size:14px;line-height:1.5;color:#44546a;white-space:pre-line">${esc(d.from.address)}</div>
      <div style="font-size:14px;color:#44546a">${esc(d.from.email)} · ${esc(d.from.phone)}</div>${d.from.vat ? `<div style="font-size:14px;color:#44546a">VAT ${esc(d.from.vat)}</div>` : ''}</td>
    <td style="vertical-align:top;text-align:right">
      <div style="font-size:14px">Invoice no. <b>${esc(d.number)}</b></div>
      <div style="font-size:14px">Date: ${ukDate(d.date)}</div><div style="font-size:14px">Due: <b>${ukDate(d.due)}</b></div></td>
  </tr></table>
  <div style="margin:26px 0 18px;font-size:14px"><div style="color:#6b7785;font-size:12px;text-transform:uppercase;letter-spacing:.06em">Bill to</div>
    <div style="font-weight:700">${esc(d.to.company || d.to.name)}</div>${d.to.company ? `<div>${esc(d.to.name)}</div>` : ''}<div>${esc(d.to.email)}</div></div>
  <table style="width:100%;border-collapse:collapse;font-size:14px">
    <tr><th style="text-align:left;padding:10px 8px;border-bottom:2px solid #13294b">Description</th><th style="text-align:right;padding:10px 8px;border-bottom:2px solid #13294b;width:120px">Amount</th></tr>
    ${d.lines.map((l) => `<tr><td style="padding:10px 8px;border-bottom:1px solid #dbe4ee">${esc(l.description)}</td><td style="padding:10px 8px;border-bottom:1px solid #dbe4ee;text-align:right">${gbp(l.amount)}</td></tr>`).join('')}
    <tr><td style="padding:12px 8px;text-align:right;font-weight:700">Total due</td><td style="padding:12px 8px;text-align:right;font-weight:800;font-size:18px">${gbp(total)}</td></tr>
  </table>
  <div style="margin-top:22px;padding:14px 16px;background:#f3f7fb;border-radius:10px;font-size:14px;line-height:1.5"><b>How to pay</b><div style="white-space:pre-line">${esc(d.payment || (d.payLink ? '' : 'Please contact us for payment details.'))}</div>${d.payLink ? `<p style="margin:12px 0 4px"><a href="${esc(d.payLink)}" style="display:inline-block;background:#2e9e6b;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:700">Pay ${gbp(total)} online</a></p>` : ''}${/Payment reference:/.test(d.payment) ? '' : `<div style="margin-top:6px">Please use <b>${esc(d.number)}</b> as the reference.</div>`}</div>
  ${d.note ? `<p style="font-size:14px;margin-top:16px;white-space:pre-line">${esc(d.note)}</p>` : ''}
  <p style="font-size:12px;color:#6b7785;margin-top:24px">Thank you for your business.</p></div>
  <div style="background:#eef5fc;color:#44546a;font-size:12px;padding:10px 28px">Booked through <b style="color:#123459">Property Inventory Direct</b> · propertyinventorydirect.co.uk</div></div>`;
  return standalone ? `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Invoice ${esc(d.number)}</title><style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}@media print{body{margin:0}@page{margin:12mm}}</style></head><body style="margin:0;background:#fff">${body}</body></html>` : body;
}

/** The "How to pay" text from a clerk's invoice settings: bank transfer (BACS) details and any note. */
export function paymentText(s: any, ref?: string) {
  const bacs = [s?.bank_name && `Account name: ${s.bank_name}`, s?.sort_code && `Sort code: ${s.sort_code}`, s?.account_no && `Account number: ${s.account_no}`, s?.account_no && ref && `Payment reference: ${ref}`].filter(Boolean).join('\n');
  return [bacs && `Bank transfer (BACS)\n${bacs}`, s?.pay_note].filter(Boolean).join('\n\n');
}
