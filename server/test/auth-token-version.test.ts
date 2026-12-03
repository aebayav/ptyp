import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../src/db', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

import jwt from 'jsonwebtoken';
import { requireAuth, signToken } from '../src/auth';
import { config } from '../src/config';

function run(token: string | null) {
  const req: any = { headers: token ? { authorization: `Bearer ${token}` } : {} };
  const res: any = { statusCode: 200, body: null, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  let nextCalled = false;
  return requireAuth(req, res, () => { nextCalled = true; }).then(() => ({ req, res, nextCalled }));
}

const dbUser = (tv: number) => ({ rowCount: 1, rows: [{ id: 7, username: 'saha1', role: 'field', supplier_id: null, token_version: tv }] });

describe('requireAuth + token_version', () => {
  beforeEach(() => query.mockReset());

  it('güncel sürümlü token kabul edilir ve token_version req.user\'a sızmaz', async () => {
    query.mockResolvedValue(dbUser(3));
    const { req, nextCalled } = await run(signToken({ id: 7, token_version: 3 }));
    expect(nextCalled).toBe(true);
    expect(req.user).toEqual({ id: 7, username: 'saha1', role: 'field', supplier_id: null });
  });

  it('şifre değişimi/oturum kapatma sonrası eski token reddedilir', async () => {
    query.mockResolvedValue(dbUser(4));
    const { res, nextCalled } = await run(signToken({ id: 7, token_version: 3 }));
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(401);
  });

  it('tv alanı olmayan eski token sürüm 1 sayılır (yükseltmede herkes atılmaz)', async () => {
    const legacy = jwt.sign({ uid: 7 }, config.jwtSecret, { expiresIn: '1h' });
    query.mockResolvedValue(dbUser(1));
    expect((await run(legacy)).nextCalled).toBe(true);
    query.mockResolvedValue(dbUser(2));
    expect((await run(legacy)).nextCalled).toBe(false);
  });

  it('token yoksa 401', async () => {
    const { res } = await run(null);
    expect(res.statusCode).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});
