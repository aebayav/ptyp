// RFC 3161 zaman damgası istemcisi (bağımlılıksız, minimal DER).
// Bir SHA-256 özeti için TimeStampReq üretir, TSA'ya gönderir ve yanıttaki
// TimeStampToken'ı (CMS SignedData) olduğu gibi saklanmak üzere döndürür.
// Token bağımsız olarak `openssl ts -verify` ile doğrulanabilir.
import crypto from 'crypto';

// ---------------------------------------------------------------- DER yardımcıları

function derLen(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

const tlv = (tag: number, value: Buffer) => Buffer.concat([Buffer.from([tag]), derLen(value.length), value]);
const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items));

function derInt(value: Buffer | number): Buffer {
  let b = typeof value === 'number' ? Buffer.from([value]) : value;
  let i = 0;
  while (i < b.length - 1 && b[i] === 0 && (b[i + 1] & 0x80) === 0) i++;
  b = b.subarray(i);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return tlv(0x02, b);
}

// sha256: 2.16.840.1.101.3.4.2.1
const OID_SHA256 = Buffer.from([0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01]);
const DER_NULL = Buffer.from([0x05, 0x00]);
const DER_TRUE = Buffer.from([0x01, 0x01, 0xff]);

/** TimeStampReq (v1, SHA-256, nonce, certReq=true). */
export function buildTimeStampReq(sha256: Buffer, nonce: Buffer = crypto.randomBytes(8)): Buffer {
  if (sha256.length !== 32) throw new Error('SHA-256 özeti 32 bayt olmalı.');
  const messageImprint = seq(seq(OID_SHA256, DER_NULL), tlv(0x04, sha256));
  return seq(derInt(1), messageImprint, derInt(nonce), DER_TRUE);
}

interface Node {
  tag: number;
  start: number; // TLV başlangıcı
  valueStart: number;
  end: number;
}

function readNode(buf: Buffer, pos: number): Node {
  const tag = buf[pos];
  let len = buf[pos + 1];
  let off = pos + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new Error('Desteklenmeyen DER uzunluğu.');
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | buf[off + i];
    off += n;
  }
  const end = off + len;
  if (end > buf.length) throw new Error('DER verisi kesik.');
  return { tag, start: pos, valueStart: off, end };
}

function children(buf: Buffer, node: Node): Node[] {
  const out: Node[] = [];
  let p = node.valueStart;
  while (p < node.end) {
    const c = readNode(buf, p);
    out.push(c);
    p = c.end;
  }
  return out;
}

export interface TimeStampResult {
  token: Buffer; // TimeStampToken (ContentInfo) DER
  genTime: string | null; // ISO 8601
}

/** TimeStampResp'i çözer: durum "granted" (0) / "grantedWithMods" (1) değilse hata. */
export function parseTimeStampResp(resp: Buffer, expectedImprint?: Buffer): TimeStampResult {
  const root = readNode(resp, 0);
  const [statusInfo, token] = children(resp, root);
  if (!statusInfo) throw new Error('Geçersiz zaman damgası yanıtı.');
  const statusNode = children(resp, statusInfo)[0];
  const status = resp[statusNode.valueStart];
  if (status > 1 || !token) throw new Error(`Zaman damgası sunucusu isteği reddetti (durum ${status}).`);
  const tokenDer = resp.subarray(token.start, token.end);
  if (expectedImprint && !tokenDer.includes(expectedImprint)) {
    throw new Error('Zaman damgası, gönderilen özeti içermiyor.');
  }
  return { token: Buffer.from(tokenDer), genTime: findGeneralizedTime(tokenDer) };
}

/** TSTInfo içindeki ilk GeneralizedTime (genTime) değerini ISO'ya çevirir. */
export function findGeneralizedTime(der: Buffer): string | null {
  for (let i = 0; i < der.length - 16; i++) {
    if (der[i] !== 0x18) continue;
    const len = der[i + 1];
    if (len < 15 || len > 24) continue;
    const s = der.subarray(i + 2, i + 2 + len).toString('latin1');
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\.\d+)?Z$/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] || ''}Z`;
  }
  return null;
}

/** Özeti TSA'ya damgalatır. */
export async function requestTimestamp(url: string, sha256: Buffer, timeoutMs = 15_000): Promise<TimeStampResult> {
  const nonce = crypto.randomBytes(8);
  nonce[0] &= 0x7f; // pozitif tamsayı; DER kodlaması sabit kalsın
  nonce[0] |= 0x01;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' },
    body: new Uint8Array(buildTimeStampReq(sha256, nonce)),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Zaman damgası sunucusu HTTP ${res.status} döndü.`);
  const result = parseTimeStampResp(Buffer.from(await res.arrayBuffer()), sha256);
  // Yanıt bu isteğe ait olmalı (tekrar oynatma koruması)
  if (!result.token.includes(derInt(nonce))) throw new Error('Zaman damgası yanıtındaki nonce isteğe uymuyor.');
  return result;
}

/** Yalnızca TimeStampToken'dan (TSA yanıtı olmadan) openssl'in okuyabileceği bir TimeStampResp üretir. */
export function wrapTokenAsResp(token: Buffer): Buffer {
  return seq(seq(derInt(0)), token);
}
