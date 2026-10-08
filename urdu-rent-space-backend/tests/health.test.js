const request = require('supertest');
const { app } = require('../src/app');

describe('GET /health/live', () => {
  it('returns 200 without needing a database connection', async () => {
    const res = await request(app).get('/health/live');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('OK');
  });
});
