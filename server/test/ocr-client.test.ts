import { afterEach, describe, expect, it } from 'vitest';
import { ocrAuthHeaders } from '../src/ocr-client';

describe('ocrAuthHeaders', () => {
  const prev = process.env.OCR_API_TOKEN;
  afterEach(() => {
    if (prev === undefined) delete process.env.OCR_API_TOKEN;
    else process.env.OCR_API_TOKEN = prev;
  });

  it('token yoksa başlık eklemez', () => {
    delete process.env.OCR_API_TOKEN;
    expect(ocrAuthHeaders()).toEqual({});
  });

  it('token varsa x-ocr-token gönderir', () => {
    process.env.OCR_API_TOKEN = '  gizli-123 ';
    expect(ocrAuthHeaders()).toEqual({ 'x-ocr-token': 'gizli-123' });
  });
});
