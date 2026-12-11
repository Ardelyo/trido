import { describe, expect, it } from 'vitest';
import { parseInterpretation } from '../services/voiceInterpret';

describe('layer 2: what the model may answer', () => {
  it('reads one command, with or without a code fence', () => {
    expect(parseInterpretation('```json\n{"kind":"mark","style":"circle","target":"akar"}\n```'))
      .toEqual({ kind: 'mark', style: 'circle', target: 'akar' });
    expect(parseInterpretation('{"kind":"move","target":null,"direction":"left"}'))
      .toEqual({ kind: 'move', target: null, direction: 'left' });
    expect(parseInterpretation('{"kind":"open_screen","screen":"settings"}')).toEqual({ kind: 'open_screen', screen: 'settings' });
  });

  it('passes on content requests and talk that was not meant for Trido', () => {
    expect(parseInterpretation('{"kind":"content"}')).toEqual({ kind: 'content' });
    expect(parseInterpretation('{"kind":"ignore"}')).toEqual({ kind: 'ignore' });
  });

  it('refuses anything destructive, unknown or malformed', () => {
    for (const bad of [
      '{"kind":"confirmed","action":"CLEAR_CANVAS"}',
      '{"kind":"confirm_request","action":"CLEAR_CANVAS"}',
      '{"kind":"mark","style":"scribble","target":"akar"}',
      '{"kind":"move","target":"a","direction":"sideways"}',
      '{"kind":"open_screen","screen":"admin"}',
      '{"kind":"delete_everything"}',
      '{"kind":"undo"}',
      'Baik, akan saya lakukan.',
    ]) expect(parseInterpretation(bad), bad).toBeNull();
  });

  it('drops extra fields the model adds', () => {
    expect(parseInterpretation('{"kind":"arrange","delete":true}')).toEqual({ kind: 'arrange' });
  });
});
