// k6 load test: ramps virtual users that each send batches of events.
// Run: k6 run load/ingest.js   (or the docker command in the README)
// Tune with RATE (requests/s), BATCH (events per request) and DURATION.
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const API_KEY = __ENV.API_KEY || 'dev-key-1';
const BATCH = Number(__ENV.BATCH || 50);

const eventsSent = new Counter('events_sent');

export const options = {
  scenarios: {
    // RATE requests per second, each a batch of BATCH events (default 100 x 50 = 5,000 events/s).
    steady: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 100),
      timeUnit: '1s',
      duration: __ENV.DURATION || '60s',
      preAllocatedVUs: 50,
      maxVUs: 200,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{expected_response:true}': ['p(95)<750'],
  },
};

export default function () {
  const events = [];
  for (let i = 0; i < BATCH; i++) {
    events.push({
      eventId: `${__VU}-${__ITER}-${i}-${Date.now()}`,
      type: i % 5 === 0 ? 'order.created' : 'page.view',
      source: 'k6',
      payload: { vu: __VU, iter: __ITER, path: '/products/' + (i % 20) },
    });
  }
  const res = http.post(`${BASE_URL}/events/batch`, JSON.stringify({ events }), {
    headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
  });
  check(res, { 'accepted (202)': (r) => r.status === 202 });
  if (res.status === 202) eventsSent.add(BATCH);
}
