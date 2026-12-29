import { describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('../src/services/http', () => ({ http: { post, get: vi.fn() } }));

import { matchFaces, FACE_MATCH_CONFIGURED } from '../src/services/faceMatch';

describe('Didit face match', () => {
  it('sends both photos to /v3/face-match/ without keeping them at Didit, and reads the score', async () => {
    post.mockResolvedValueOnce({ data: { request_id: 'r1', face_match: { status: 'Approved', score: 87.5, warnings: [] } } });
    const img = { buf: Buffer.from('x'), mime: 'image/jpeg' };
    const r = await matchFaces(img, img, 'KN-1234567');
    expect(r).toEqual({ status: 'Approved', score: 87.5, warning: undefined });
    const [url, form, cfg] = post.mock.calls[0];
    expect(url).toBe('https://verification.didit.me/v3/face-match/');
    expect(cfg.headers['x-api-key']).toBe('didit_key');
    const f = form as FormData;
    expect(f.get('user_image')).toBeInstanceOf(Blob);
    expect(f.get('ref_image')).toBeInstanceOf(Blob);
    expect(f.get('save_api_request')).toBe('false');
    expect(f.get('face_match_score_decline_threshold')).toBe('55');
    expect(f.get('vendor_data')).toBe('KN-1234567');
    expect(FACE_MATCH_CONFIGURED()).toBe(true);
  });

  it('a low score is a decline, with the reason', async () => {
    post.mockResolvedValueOnce({ data: { face_match: { status: 'Declined', score: 20, warnings: [{ risk: 'LOW_FACE_MATCH_SIMILARITY' }] } } });
    const img = { buf: Buffer.from('x'), mime: 'image/jpeg' };
    expect(await matchFaces(img, img)).toEqual({ status: 'Declined', score: 20, warning: 'LOW_FACE_MATCH_SIMILARITY' });
  });
});
