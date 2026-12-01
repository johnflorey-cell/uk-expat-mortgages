// Adviser only: creates a client's Dropbox folder and returns their fact-find link.
// Needs Cloudflare secrets ADVISER_PASSWORD and DROPBOX_REFRESH_TOKEN.
import { cfg, json, cleanName, accessToken, ensureFolder, rpc, sign, encodeToken, SUBFOLDERS } from '../_lib/dbx.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function same(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || !b || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const tidy = s => cleanName(s).replace(/[^\p{L}\p{N} '\-.]/gu, '').trim().slice(0, 40);
// Finds a client's existing folder "<SURNAME> <First> - <Mon YYYY>" in any month; newest wins. Never creates one.
async function findFolder(c, tok, last, first) {
  const want = (last + ' ' + first + ' - ').toLowerCase(), hits = [];
  let r = await rpc(c, tok, 'files/list_folder', { path: c.base, recursive: false, limit: 2000 });
  for (let n = 0; n < 20; n++) {
    if (!r.ok) throw new Error('list ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const j = await r.json();
    for (const e of j.entries || []) if (e['.tag'] === 'folder' && e.name.toLowerCase().startsWith(want)) hits.push(e.name);
    if (!j.has_more) break;
    r = await rpc(c, tok, 'files/list_folder/continue', { cursor: j.cursor });
  }
  const when = n => { const m = / - ([A-Za-z]{3}) (\d{4})$/.exec(n); return m ? +m[2] * 12 + MONTHS.indexOf(m[1]) : -1; };
  hits.sort((a, b) => when(b) - when(a));
  return hits[0] || null;
}
const title = s => s.replace(/(^|[\s'-])(\p{L})/gu, (m, p, ch) => p + ch.toUpperCase());

export async function onRequestPost({ request, env }) {
  const c = cfg(env);
  if (!env.ADVISER_PASSWORD) return json({ ok: false, error: 'no_password_set' }, 503);
  if (!c.token) return json({ ok: false, error: 'not_configured' }, 503);
  let b;
  try { b = await request.json(); } catch (e) { return json({ ok: false, error: 'bad_request' }, 400); }
  if (!same(b.password, env.ADVISER_PASSWORD)) {
    await new Promise(r => setTimeout(r, 1200));
    return json({ ok: false, error: 'wrong_password' }, 401);
  }
  const first = title(tidy(b.first)), last = tidy(b.last).toUpperCase();
  if (!first || !last) return json({ ok: false, error: 'name_needed' }, 400);

  if (b.mode === 'docs') {
    try {
      const tok = await accessToken(c);
      const folder = await findFolder(c, tok, last, first);
      if (!folder) return json({ ok: false, error: 'no_folder' }, 404);
      for (const s of SUBFOLDERS) await ensureFolder(c, tok, c.base + '/' + folder + '/' + s);
      const firstName = first.split(' ')[0];
      const link = new URL('/c/' + encodeToken(firstName, folder) + '.' + (await sign(env, folder)) + '?d=1', request.url).toString();
      return json({ ok: true, folder, created: false, docs: true, first: firstName, link });
    } catch (e) {
      console.log('docs-link error', e && e.message);
      return json({ ok: false, error: 'dropbox' }, 502);
    }
  }

  const now = new Date(Date.now() + 3 * 3600 * 1000); // Bahrain time
  const folder = last + ' ' + first + ' - ' + MONTHS[now.getUTCMonth()] + ' ' + now.getUTCFullYear();
  try {
    const tok = await accessToken(c);
    const path = c.base + '/' + folder;
    const created = await ensureFolder(c, tok, path);
    for (const s of SUBFOLDERS) await ensureFolder(c, tok, path + '/' + s);
    const firstName = first.split(' ')[0];
    const link = new URL('/c/' + encodeToken(firstName, folder) + '.' + (await sign(env, folder)), request.url).toString();
    return json({ ok: true, folder, created, first: firstName, link });
  } catch (e) {
    console.log('new-client error', e && e.message);
    return json({ ok: false, error: 'dropbox' }, 502);
  }
}
