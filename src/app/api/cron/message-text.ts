import type Anthropic from '@anthropic-ai/sdk';

/** A tool call or thinking block may precede the model's written answer. */
export function messageText(message: Pick<Anthropic.Message, 'content'>): string {
  const block = message.content.find(part => part.type === 'text');
  if (!block) throw new Error('The model returned no text.');
  return block.text;
}
