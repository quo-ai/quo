import { beforeEach, describe, expect, it } from 'vitest';
import { enqueue, joinQueued, queued, removeQueued, resetQueues, takeQueued, takeSteering } from '../queue';
import type { Attachment } from '../types';

const file = { id: 'f1', kind: 'document', name: 'notes.txt' } as unknown as Attachment;

describe('messages sent while a reply runs', () => {
  beforeEach(() => resetQueues());

  it('wait in order, per chat, and can be taken back one by one or all at once', () => {
    enqueue('a', ' first ');
    enqueue('a', 'second');
    enqueue('b', 'other chat');
    enqueue('a', '   ');
    expect(queued('a').map(item => item.text)).toEqual(['first', 'second']);
    const removed = removeQueued('a', queued('a')[0].id);
    expect(removed?.text).toBe('first');
    expect(joinQueued(takeQueued('a'))).toBe('second');
    expect(queued('a')).toEqual([]);
    expect(queued('b')).toHaveLength(1);
  });

  it('give Code mode the words at the front only, up to the first one with files, which waits for the next message', () => {
    enqueue('a', 'stop editing tests');
    enqueue('a', 'and use pnpm');
    enqueue('a', 'see this', [file]);
    enqueue('a', 'after the file');
    expect(takeSteering('a')).toBe('stop editing tests\n\nand use pnpm');
    expect(takeSteering('a')).toBeNull();
    expect(queued('a').map(item => item.text)).toEqual(['see this', 'after the file']);
  });
});
