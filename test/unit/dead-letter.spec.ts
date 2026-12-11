import { UnrecoverableError } from 'bullmq';
import { isFinalFailure } from '../../src/queue/dead-letter';

describe('isFinalFailure', () => {
  it('keeps retrying while attempts remain', () => {
    expect(isFinalFailure(1, 5, new Error('db timeout'))).toBe(false);
    expect(isFinalFailure(4, 5, new Error('db timeout'))).toBe(false);
  });

  it('is final once the attempt budget is spent', () => {
    expect(isFinalFailure(5, 5, new Error('db timeout'))).toBe(true);
  });

  it('is final at once for unrecoverable errors', () => {
    expect(isFinalFailure(1, 5, new UnrecoverableError('bad schema'))).toBe(true);
  });

  it('treats a job without an attempts option as single-shot', () => {
    expect(isFinalFailure(1, undefined, new Error('x'))).toBe(true);
  });
});
