import { Controller, Get, Header, Req } from '@nestjs/common';
import type { Request } from 'express';
import { renderLanding } from './landing';

/** GET / : a short page with copy-paste examples, for people opening the demo URL. */
@Controller()
export class LandingController {
  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  index(@Req() req: Request): string {
    return renderLanding(
      {
        title: 'Event Ingestion Pipeline',
        tagline:
          'Accepts bursts of events over HTTP, queues them in Redis with BullMQ and writes them to PostgreSQL with no loss and no duplicates. NestJS, BullMQ, Redis, PostgreSQL.',
        repo: 'https://github.com/rakeshpathania/event-ingestion-pipeline',
        sections: [
          {
            heading: '1. Send one event',
            text: 'The demo API key below is public. Re-send the same eventId and it is stored only once.',
            code: `curl -X POST {{BASE}}/events \\
  -H 'content-type: application/json' -H 'x-api-key: {{KEY}}' \\
  -d '{"eventId":"demo-001","type":"page.view","source":"web","payload":{"path":"/pricing"}}'`,
          },
          {
            heading: '2. Send a batch, including one bad event',
            text: 'The event with schemaVersion 9 is not supported, so the worker sends it to the dead-letter queue instead of retrying it.',
            code: `curl -X POST {{BASE}}/events/batch \\
  -H 'content-type: application/json' -H 'x-api-key: {{KEY}}' \\
  -d '{"events":[{"type":"click","source":"web"},{"type":"signup","source":"web","schemaVersion":9}]}'`,
          },
          {
            heading: '3. Look at the dead-letter queue, then replay or drop it',
            code: `curl {{BASE}}/dlq -H 'x-api-key: {{KEY}}'
curl -X POST {{BASE}}/dlq/replay -H 'x-api-key: {{KEY}}'`,
          },
          {
            heading: '4. Watch the numbers',
            text: 'Prometheus metrics: events accepted, rejected, processed, dead-lettered, queue depth and end-to-end lag.',
            code: `curl -s {{BASE}}/metrics | grep -E '^(ingest|worker|queue)_'`,
          },
          {
            heading: 'Rate limiting',
            text: 'Each API key has a token bucket in Redis. Send a burst and you will get 429 with Retry-After once the bucket is empty.',
            code: `for i in $(seq 1 40); do curl -s -o /dev/null -w '%{http_code} ' -X POST {{BASE}}/events/batch \\
  -H 'content-type: application/json' -H 'x-api-key: {{KEY}}' \\
  -d '{"events":[{"type":"a","source":"load"},{"type":"b","source":"load"},{"type":"c","source":"load"},{"type":"d","source":"load"},{"type":"e","source":"load"}]}'; done`,
          },
        ],
      },
      req,
    );
  }
}
