import { describe, it, expect } from 'vitest';
import { sanitizeRequestKeys } from '../src/security';

describe('sanitizeRequestKeys', () => {
  it('iç içe __proto__ / constructor / prototype anahtarlarını siler, diğerlerini korur', () => {
    const body = JSON.parse(
      '{"name":"a","__proto__":{"isAdmin":true},"items":[{"constructor":{"x":1},"qty":2}],"meta":{"prototype":1,"ok":true}}'
    );
    const req: any = { body };
    let called = false;
    sanitizeRequestKeys(req, {} as any, () => {
      called = true;
    });
    expect(called).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(req.body, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(req.body.items[0], 'constructor')).toBe(false);
    expect(req.body.items[0].qty).toBe(2);
    expect(req.body.meta).toEqual({ ok: true });
    expect(({} as any).isAdmin).toBeUndefined();
  });
});
