import { describe, expect, it } from 'vitest';
import { chatPrompt } from '../../../shared/prompts';

describe('the offline chat prompt', () => {
  const local = chatPrompt('local');

  it('is short, and keeps plain words and no closing offer', () => {
    expect(local.split('\n').filter(Boolean)).toHaveLength(2);
    expect(local).toMatch(/plainly/);
    expect(local).toMatch(/closing summary/);
    expect(local).toMatch(/offer to do more/);
  });

  it('does not push a small model to be brief: that cost the smallest one a third of its right answers', () => {
    expect(local).not.toMatch(/answer first|short sentences|concise/i);
  });

  it('leaves the cloud prompt’s full writing rules as they are', () => {
    expect(chatPrompt('cloud')).toMatch(/Start with the answer or the result/);
  });
});
