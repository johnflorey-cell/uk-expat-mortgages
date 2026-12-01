// Adviser only: creates a client's Dropbox folder and returns their fact-find link.
// Needs Cloudflare secrets ADVISER_PASSWORD and DROPBOX_REFRESH_TOKEN.
import { cfg, json, cleanName, accessToken, ensureFolder, sign, encodeToken, SUBFOLDERS, MONTHS, findFolder, same, tidyName, titleCase } from '../_lib/dbx.js';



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
  const first = titleCase(tidyName(b.first)), last = tidyName(b.last).toUpperCase();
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
