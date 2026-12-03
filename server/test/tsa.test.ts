import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { buildTimeStampReq, parseTimeStampResp, findGeneralizedTime, wrapTokenAsResp } from '../src/tsa';
import { anchorCanonical, anchorDigest } from '../src/ledger-anchor';

const hash = crypto.createHash('sha256').update('x').digest();

// Minimal DER yardımcıları (test verisi üretmek için)
const tlv = (tag: number, v: Buffer) => {
  const len = v.length < 0x80 ? Buffer.from([v.length]) : Buffer.from([0x82, v.length >> 8, v.length & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, v]);
};
const seq = (...x: Buffer[]) => tlv(0x30, Buffer.concat(x));
const int = (n: number) => tlv(0x02, Buffer.from([n]));

function fakeToken(imprint: Buffer, time = '20261203083518Z') {
  return seq(tlv(0x06, Buffer.from([0x2a, 0x86, 0x48])), tlv(0x04, imprint), tlv(0x18, Buffer.from(time, 'latin1')));
}

describe('RFC 3161 TimeStampReq', () => {
  it('v1, SHA-256 OID, özet, nonce ve certReq içerir', () => {
    const nonce = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);
    const req = buildTimeStampReq(hash, nonce);
    expect(req[0]).toBe(0x30);
    expect(req.subarray(2, 5)).toEqual(Buffer.from([0x02, 0x01, 0x01])); // version 1
    expect(req.includes(Buffer.from('608648016503040201', 'hex'))).toBe(true); // sha256 OID
    expect(req.includes(Buffer.concat([Buffer.from([0x04, 0x20]), hash]))).toBe(true);
    expect(req.includes(Buffer.concat([Buffer.from([0x02, 0x08]), nonce]))).toBe(true);
    expect(req.subarray(-3)).toEqual(Buffer.from([0x01, 0x01, 0xff]));
    expect(req[1]).toBe(req.length - 2);
  });

  it('yüksek bitli nonce için başına 0 ekler', () => {
    const req = buildTimeStampReq(hash, Buffer.from([0x80, 1, 2, 3]));
    expect(req.includes(Buffer.from([0x02, 0x05, 0x00, 0x80, 1, 2, 3]))).toBe(true);
  });

  it('32 bayt olmayan özeti reddeder', () => {
    expect(() => buildTimeStampReq(Buffer.alloc(20))).toThrow();
  });
});

describe('RFC 3161 TimeStampResp', () => {
  it('granted yanıttan token ve genTime çıkarır', () => {
    const token = fakeToken(hash);
    const r = parseTimeStampResp(seq(seq(int(0)), token), hash);
    expect(r.token).toEqual(token);
    expect(r.genTime).toBe('2026-12-03T08:35:18Z');
  });

  it('reddedilen isteği hata olarak döndürür', () => {
    expect(() => parseTimeStampResp(seq(seq(int(2))), hash)).toThrow(/durum 2/);
  });

  it('başka bir özeti içeren tokenı reddeder', () => {
    const other = crypto.createHash('sha256').update('y').digest();
    expect(() => parseTimeStampResp(seq(seq(int(0)), fakeToken(other)), hash)).toThrow(/özeti içermiyor/);
  });

  it('kesirli saniyeli genTime', () => {
    expect(findGeneralizedTime(fakeToken(hash, '20261203083518.123Z'))).toBe('2026-12-03T08:35:18.123Z');
  });

  it('wrapTokenAsResp çözülebilir bir yanıt üretir', () => {
    const token = fakeToken(hash);
    expect(parseTimeStampResp(wrapTokenAsResp(token), hash).token).toEqual(token);
  });
});

describe('defter damgası metni', () => {
  it('sabit biçimde üretilir', () => {
    const c = anchorCanonical({ project_id: 7, anchor_date: '2026-12-03', head_entry_id: 42, head_hash: 'abc', entry_count: 40 });
    expect(c).toBe('PTYP-LEDGER-V1|7|2026-12-03|42|abc|40');
    expect(anchorDigest(c).toString('hex')).toBe(crypto.createHash('sha256').update(c).digest('hex'));
  });
});
