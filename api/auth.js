import { sql, currentUser, session, json, fail, post, limit, digest, cookie } from '../lib/db.js';

const profileMarker = '!browser-profile';

function profileLogin(browserKey, name) {
  if (typeof browserKey !== 'string' || !/^[a-f0-9]{64}$/.test(browserKey)) {
    throw Object.assign(Error('Для входа разреши сохранение данных сайта в браузере.'), { status: 400 });
  }
  return digest('zico-profile:' + browserKey + ':' + name.normalize('NFC').toLowerCase()).slice(0, 32);
}

async function preserveLegacyProfile(user, browserKey) {
  if (!user || user.is_admin || !browserKey) return;
  const login = profileLogin(browserKey, user.username);
  await sql(`UPDATE zico_users SET username=$1, password_hash=$2
    WHERE id=$3 AND NOT is_admin AND password_hash='!name-only'
    AND NOT EXISTS (SELECT 1 FROM zico_users WHERE lower(username)=$1)`,
    [login, profileMarker, user.id]).catch(error => {
    if (error.code !== '23505') throw error;
  });
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const user = await currentUser(req);
      return json(res, 200, { ready: Boolean(process.env.DATABASE_URL), user: user ? { id: user.id, username: user.username } : null });
    }
    post(req);
    const { action, name, browserKey } = req.body || {};
    if (action === 'logout') {
      const token = cookie(req);
      if (token && process.env.DATABASE_URL) {
        await preserveLegacyProfile(await currentUser(req), browserKey);
        await sql('DELETE FROM zico_sessions WHERE token_hash=$1', [digest(token)]);
      }
      res.setHeader('Set-Cookie', `zico_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${process.env.VERCEL ? '; Secure' : ''}`);
      return json(res, 200, { ok: true });
    }
    const displayName = typeof name === 'string' ? name.trim().normalize('NFC') : '';
    if (action !== 'enter' || !/^[\p{L}\p{M}\p{N} ._'’\-]{1,32}$/u.test(displayName) || !/[\p{L}\p{N}]/u.test(displayName)) {
      throw Object.assign(Error('Введи имя или учебное обозначение длиной до 32 символов.'), { status: 400 });
    }
    const login = profileLogin(browserKey, displayName);
    await limit('auth:' + digest(String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0]), 8, 60);
    const existing = await currentUser(req);
    if (existing && profileLogin(browserKey, existing.username) === login) {
      await preserveLegacyProfile(existing, browserKey);
      return json(res, 200, { user: { id: existing.id, username: existing.username } });
    }
    const result = await sql(
      `INSERT INTO zico_users(username,password_hash,display_name) VALUES($1,$2,$3)
       ON CONFLICT (lower(username)) DO UPDATE SET display_name=zico_users.display_name
       WHERE zico_users.password_hash=$2 AND NOT zico_users.is_admin
       RETURNING id,display_name AS username`,
      [login, profileMarker, displayName]
    );
    const user = result.rows[0];
    if (!user) throw Object.assign(Error('Не удалось открыть профиль.'), { status: 409 });
    await session(res, user, req);
    return json(res, 200, { user });
  } catch (error) {
    fail(res, error);
  }
}
