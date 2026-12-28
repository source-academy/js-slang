import type { EditorCommandsMessage } from '@sourceacademy/common-editor-commands';
import type { IChannel, IConduit } from '@sourceacademy/conductor/conduit';
import { EditorCommandsWebPlugin } from '@sourceacademy/web-editor-commands';
import { describe, expect, test } from 'vitest';

import { Chapter } from '../../../../langs';
import SourceEditorCommandsPlugin from '../index';

class TestChannel<T> implements IChannel<T> {
  readonly name = 'test';
  private readonly subscribers = new Set<(message: T) => void>();
  peer?: TestChannel<T>;
  send(message: T): void {
    this.peer?.emit(message);
  }
  subscribe(subscriber: (message: T) => void): void {
    this.subscribers.add(subscriber);
  }
  unsubscribe(subscriber: (message: T) => void): void {
    this.subscribers.delete(subscriber);
  }
  close(): void {
    this.subscribers.clear();
  }
  private emit(message: T): void {
    for (const subscriber of this.subscribers) subscriber(message);
  }
}

class TestWeb extends EditorCommandsWebPlugin {}

function unused(): never {
  throw new Error('The editor commands plugins do not use the conduit');
}

const conduit: IConduit = {
  ready: Promise.resolve(),
  state: 'ready',
  onConnectionError: unused,
  registerPlugin: unused,
  unregisterPlugin: unused,
  lookupPlugin: unused,
  terminate: unused,
};

/** The plugin of the language, and the web plugin of the host, over a pair of channels. */
async function connect(chapter: Chapter) {
  const runnerChannel = new TestChannel<EditorCommandsMessage>();
  const webChannel = new TestChannel<EditorCommandsMessage>();
  runnerChannel.peer = webChannel;
  webChannel.peer = runnerChannel;
  const web = new TestWeb(conduit, [webChannel]);
  new SourceEditorCommandsPlugin(conduit, [runnerChannel], chapter);
  await Promise.resolve();
  await Promise.resolve();
  return web;
}

const at = (line: number, character: number) => ({ line, character });
const CODE = 'function f(x) {\n  const y = x + 1;\n  return y;\n}\ndisplay(f(1));';

describe('the editor commands of Source, as the host receives them', () => {
  test('are the three commands, with the keys of the shortcuts document', async () => {
    const web = await connect(Chapter.SOURCE_1);
    expect(web.commands?.map(({ id, keys }) => [id, keys])).toEqual([
      ['bring-to-declaration', ['Mod-B']],
      ['modify-occurrences', ['Mod-M']],
      ['highlight-scope', ['Mod-Shift-H']],
    ]);
    expect(web.commands?.find(c => c.id === 'bring-to-declaration')?.opensDocumentation).toBe(true);
  });

  test('bring to declaration moves the cursor to the declaration', async () => {
    const web = await connect(Chapter.SOURCE_1);
    // On the use of `y` in `return y;`.
    expect(await web.run('bring-to-declaration', CODE, at(2, 9))).toEqual([
      { type: 'moveCursor', position: at(1, 8) },
    ]);
  });

  test('bring to declaration on a name of the library opens its documentation', async () => {
    const web = await connect(Chapter.SOURCE_1);
    expect(await web.run('bring-to-declaration', CODE, at(4, 3))).toEqual([
      { type: 'openDocumentation', name: 'display' },
    ]);
  });

  test('bring to declaration on a library name of a later chapter opens nothing', async () => {
    const web = await connect(Chapter.SOURCE_1);
    expect(await web.run('bring-to-declaration', 'pair(1, 2);', at(0, 2))).toEqual([]);
    const web2 = await connect(Chapter.SOURCE_2);
    expect(await web2.run('bring-to-declaration', 'pair(1, 2);', at(0, 2))).toEqual([
      { type: 'openDocumentation', name: 'pair' },
    ]);
  });

  test('bring to declaration on a keyword opens the start of the documentation', async () => {
    const web = await connect(Chapter.SOURCE_1);
    expect(await web.run('bring-to-declaration', CODE, at(1, 3))).toEqual([
      { type: 'openDocumentation' },
    ]);
  });

  test('bring to declaration on a library name that the program declares goes to the declaration', async () => {
    const web = await connect(Chapter.SOURCE_1);
    const code = 'const display = 1;\ndisplay;';
    expect(await web.run('bring-to-declaration', code, at(1, 2))).toEqual([
      { type: 'moveCursor', position: at(0, 6) },
    ]);
  });

  test('bring to declaration on text of a string or a comment opens nothing', async () => {
    const web = await connect(Chapter.SOURCE_1);
    expect(await web.run('bring-to-declaration', '"display";', at(0, 3))).toEqual([]);
    expect(await web.run('bring-to-declaration', '// const', at(0, 5))).toEqual([]);
    expect(await web.run('bring-to-declaration', '/* display\n const */', at(1, 3))).toEqual([]);
    expect(await web.run('bring-to-declaration', '`display ${1}`;', at(0, 3))).toEqual([]);
    // A string that is not closed: the tokenizer stops, and there is no name there.
    expect(await web.run('bring-to-declaration', '"display', at(0, 3))).toEqual([]);
  });

  test('bring to declaration on a property of an object opens nothing', async () => {
    const web = await connect(Chapter.SOURCE_1);
    expect(await web.run('bring-to-declaration', 'x.display;', at(0, 4))).toEqual([]);
  });

  test('bring to declaration finds a name on a later line, and at the end of the name', async () => {
    const web = await connect(Chapter.SOURCE_1);
    const code = '1;\n\n  display(1);';
    expect(await web.run('bring-to-declaration', code, at(2, 9))).toEqual([
      { type: 'openDocumentation', name: 'display' },
    ]);
    expect(await web.run('bring-to-declaration', code, at(2, 2))).toEqual([
      { type: 'openDocumentation', name: 'display' },
    ]);
  });

  test('bring to declaration on anything else opens and moves nothing', async () => {
    const web = await connect(Chapter.SOURCE_1);
    expect(await web.run('bring-to-declaration', 'unknownName;', at(0, 3))).toEqual([]);
    expect(await web.run('bring-to-declaration', '  ;', at(0, 1))).toEqual([]);
  });

  test('modify occurrences selects them in the order of the code', async () => {
    const web = await connect(Chapter.SOURCE_1);
    expect(await web.run('modify-occurrences', CODE, at(2, 9))).toEqual([
      {
        type: 'select',
        ranges: [
          { start: at(1, 8), end: at(1, 9) },
          { start: at(2, 9), end: at(2, 10) },
        ],
      },
    ]);
  });

  test('highlight scope marks the scope of a declared name', async () => {
    const web = await connect(Chapter.SOURCE_1);
    const [effect] = await web.run('highlight-scope', CODE, at(1, 8));
    expect(effect.type).toBe('highlight');
    expect(effect.type === 'highlight' && effect.ranges.length).toBeGreaterThan(0);
  });

  test('a command that is not offered is refused', async () => {
    const web = await connect(Chapter.SOURCE_1);
    await expect(web.run('format-code', CODE, at(0, 0))).rejects.toThrow(/not offered/);
  });
});
