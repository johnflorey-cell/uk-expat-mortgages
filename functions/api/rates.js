// Adviser only: saves an indicative rates PDF (client copy, no lender names) and the adviser copy
// (with lender names) into the client's existing "05 Lender and Offer" folder.
// Needs Cloudflare secrets ADVISER_PASSWORD and DROPBOX_REFRESH_TOKEN.
import { cfg, json, cleanName, accessToken, ensureFolder, upload, findFolder, same, tidyName, titleCase } from '../_lib/dbx.js';

const MAX = 10 * 1024 * 1024;

async function pdfBuf(f) {
  if (!f || typeof f !== 'object' || !f.size || f.size > MAX) return null;
  const buf = await f.arrayBuffer();
  return new TextDecoder().decode(new Uint8Array(buf.slice(0, 5))) === '%PDF-' ? buf : null;
}

export async function onRequestPost({ request, env }) {
  const c = cfg(env);
  if (!env.ADVISER_PASSWORD) return json({ ok: false, error: 'no_password_set' }, 503);
  if (!c.token) return json({ ok: false, error: 'not_configured' }, 503);
  let form;
  try { form = await request.formData(); } catch (e) { return json({ ok: false, error: 'bad_request' }, 400); }
  if (!same(form.get('password'), env.ADVISER_PASSWORD)) {
    await new Promise(r => setTimeout(r, 1200));
    return json({ ok: false, error: 'wrong_password' }, 401);
  }
  const first = titleCase(tidyName(form.get('first'))), last = tidyName(form.get('last')).toUpperCase();
  if (!first || !last) return json({ ok: false, error: 'name_needed' }, 400);
  const client = await pdfBuf(form.get('client')), adviser = await pdfBuf(form.get('adviser'));
  if (!client || !adviser) return json({ ok: false, error: 'bad_pdf' }, 400);

  try {
    const tok = await accessToken(c);
    const folder = await findFolder(c, tok, last, first);
    if (!folder) return json({ ok: false, error: 'no_folder' }, 404);
    const dir = c.base + '/' + folder + '/05 Lender and Offer';
    await ensureFolder(c, tok, dir);
    const stamp = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
    const base = cleanName('Indicative rates - ' + first.split(' ')[0] + ' ' + titleCase(last.toLowerCase()) + ' - ' + stamp);
    const n1 = await upload(c, tok, dir + '/' + base + '.pdf', client);
    const n2 = await upload(c, tok, dir + '/' + base + ' - ADVISER COPY with lenders.pdf', adviser);
    return json({ ok: true, folder, saved: [n1, n2] });
  } catch (e) {
    console.log('rates error', e && e.message);
    return json({ ok: false, error: 'dropbox' }, 502);
  }
}
