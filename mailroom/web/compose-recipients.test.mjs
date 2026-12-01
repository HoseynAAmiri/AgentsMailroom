import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryCc, mentionAt, hasPrimaryRecipient } from './src/lib/compose-recipients.ts';

test('additional To recipients and Cc are delivered once', () => {
  assert.deepEqual(deliveryCc('a1', ['a2', 'a3'], ['a2', 'a4', 'a1']), ['a2', 'a3', 'a4']);
});
test('mention matching uses the caret and rejects email addresses', () => {
  assert.deepEqual(mentionAt('hello @a2 later', 9), { start: 6, end: 9, query: 'a2' });
  assert.deepEqual(mentionAt('@', 1), { start: 0, end: 1, query: '' });
  assert.equal(mentionAt('mail@example', 12), null);
});

test('Cc or mentions alone cannot replace the required To recipient', () => {
  assert.equal(hasPrimaryRecipient(''), false);
  assert.equal(hasPrimaryRecipient('   '), false);
  assert.equal(hasPrimaryRecipient('a1'), true);
});
