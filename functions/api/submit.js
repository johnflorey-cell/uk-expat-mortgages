// Saves a client's fact-find PDF and documents into their Dropbox folder.
// Needs the Cloudflare secret DROPBOX_REFRESH_TOKEN (from /setup/dropbox/).
import { cfg, json, cleanName, accessToken, folderExists, upload, verify } from '../_lib/dbx.js';

const MAX_FILE = 25 * 1024 * 1024, MAX_TOTAL = 80 * 1024 * 1024, MAX_FILES = 20;
// Checklist category sent with each document -> client subfolder. Anything else stays in 00 Client Uploads.
const CAT_FOLDER = { id: '02 ID and Visa', inc: '03 Income and Bank', dep: '03 Income and Bank', prop: '04 Property' };
// Clean a file name but keep its extension if it has to be shortened
function safeName(n) {
  const full = String(n || '').slice(0, 400).replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim() || 'document';
  const m = /(\.[A-Za-z0-9]{1,5})$/.exec(full), ext = m ? m[1] : '';
  return full.length <= 120 ? full : full.slice(0, 120 - ext.length) + ext;
}
const OK_EXT = /\.(pdf|jpe?g|png|heic|heif|webp|gif|tiff?|docx?|xlsx?|txt)$/i;

export async function onRequestGet({ env }) {
  return json({ ready: !!cfg(env).token });
}

// Email John that something arrived (name, file count and folder only; no client answers or documents)
async function notify(env, who, client, hasFF, nDocs) {
  const to = env.NOTIFY_EMAIL || 'john.florey@opesfp.com';
  const when = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' (Bahrain)';
  const what = [hasFF ? 'Fact-find' : '', nDocs ? nDocs + ' document' + (nDocs > 1 ? 's' : '') : ''].filter(Boolean).join(' and ');
  try {
    const r = await fetch('https://formsubmit.co/ajax/' + to, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: 'https://www.uk-expat-mortgage.co.uk', Referer: 'https://www.uk-expat-mortgage.co.uk/fact-find/' },
      body: JSON.stringify({
        _subject: (hasFF ? 'New fact-find: ' : 'New documents: ') + who,
        _template: 'table', _captcha: 'false',
        Client: who, Received: what, 'Dropbox folder': client, Time: when
      })
    });
    console.log('notify', r.status);
  } catch (e) { console.log('notify error', e && e.message); }
}

export async function onRequestPost({ request, env, waitUntil }) {
  const c = cfg(env);
  if (!c.token) return json({ ok: false, error: 'not_configured' }, 503);
  let form;
  try { form = await request.formData(); } catch (e) { return json({ ok: false, error: 'bad_request' }, 400); }

  const client = cleanName(form.get('c'));
  if (!client || /\.\./.test(client)) return json({ ok: false, error: 'bad_client' }, 400);
  if (!(await verify(env, client, String(form.get('s') || '')))) return json({ ok: false, error: 'bad_link' }, 403);
  // Name for file names: from the form, else from the folder "<SURNAME> <First> - <Mon YYYY>"
  const fm = /^(\S+) (.+?) - [A-Za-z]{3} \d{4}$/.exec(client);
  const who = cleanName(form.get('who')) || (fm ? fm[2] + ' ' + fm[1].charAt(0) + fm[1].slice(1).toLowerCase() : 'Client');

  const ff = form.get('factfind');
  const rawDocs = form.getAll('docs'), rawCats = form.getAll('cat');
  const docs = [], cats = [];
  rawDocs.forEach((f, i) => { if (f && typeof f === 'object' && f.size > 0) { docs.push(f); cats.push(String(rawCats[i] || '')); } });
  if (!ff && !docs.length) return json({ ok: false, error: 'no_files' }, 400);
  if (docs.length > MAX_FILES) return json({ ok: false, error: 'too_many_files' }, 413);
  let total = ff ? ff.size : 0;
  for (const f of docs) {
    if (f.size > MAX_FILE) return json({ ok: false, error: 'file_too_big', name: f.name }, 413);
    if (!OK_EXT.test(f.name || '')) return json({ ok: false, error: 'file_type', name: f.name }, 415);
    total += f.size;
  }
  if (total > MAX_TOTAL) return json({ ok: false, error: 'too_big' }, 413);

  try {
    const tok = await accessToken(c);
    const folder = c.base + '/' + client;
    if (!(await folderExists(c, tok, folder))) return json({ ok: false, error: 'unknown_client' }, 404);
    const stamp = new Date().toISOString().slice(0, 10);
    let saved = 0;
    if (ff) {
      const buf = await ff.arrayBuffer();
      if (new TextDecoder().decode(new Uint8Array(buf.slice(0, 5))) !== '%PDF-') return json({ ok: false, error: 'bad_pdf' }, 400);
      await upload(c, tok, folder + '/01 Fact-find/Fact-find ' + who + ' ' + stamp + '.pdf', buf); saved++;
    }
    for (let i = 0; i < docs.length; i++) {
      const sub = CAT_FOLDER[cats[i]] || '00 Client Uploads';
      await upload(c, tok, folder + '/' + sub + '/' + safeName(who + ' - ' + docs[i].name), await docs[i].arrayBuffer()); saved++;
    }
    if (typeof waitUntil === 'function') waitUntil(notify(env, who, client, !!ff, docs.length)); else await notify(env, who, client, !!ff, docs.length);
    return json({ ok: true, saved });
  } catch (e) {
    console.log('submit error', e && e.message);
    return json({ ok: false, error: 'dropbox' }, 502);
  }
}
