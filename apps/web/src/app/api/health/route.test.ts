import { GET } from './route';
import { NextResponse } from 'next/server';

describe('GET /api/health', () => {
  it('returns status ok and shuks-web service name', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      status: 'ok',
      service: 'shuks-web'
    });
  });
});
