/** Chrome DevTools Protocol access to the workbench window; smoke.mjs opens the port. Extension tests can't press keys. */

function devtoolsPort(): string {
  const port = process.env['GGS_DEVTOOLS_PORT'];
  if (port === undefined) {
    throw new Error('GGS_DEVTOOLS_PORT is not set; run through scripts/smoke.mjs.');
  }
  return port;
}

async function workbenchSocketUrl(): Promise<string> {
  const targets: unknown = await (await fetch(`http://127.0.0.1:${devtoolsPort()}/json/list`)).json();
  const candidates: readonly unknown[] = Array.isArray(targets) ? targets : [];
  for (const target of candidates) {
    if (
      typeof target === 'object' &&
      target !== null &&
      'type' in target &&
      target.type === 'page' &&
      'url' in target &&
      typeof target.url === 'string' &&
      target.url.includes('workbench') &&
      'webSocketDebuggerUrl' in target &&
      typeof target.webSocketDebuggerUrl === 'string'
    ) {
      return target.webSocketDebuggerUrl;
    }
  }
  throw new Error(`No workbench page among DevTools targets: ${JSON.stringify(targets)}`);
}

/** Sends `commands` in order, each after the previous one's reply; returns the replies' results. */
async function send(commands: readonly { readonly method: string; readonly params: object }[]): Promise<unknown[]> {
  const socket = new WebSocket(await workbenchSocketUrl());
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  try {
    const results: unknown[] = [];
    for (const [id, command] of commands.entries()) {
      results.push(
        await new Promise((resolve, reject) => {
          const onMessage = (event: MessageEvent): void => {
            const reply: unknown = JSON.parse(String(event.data));
            if (typeof reply !== 'object' || reply === null || !('id' in reply) || reply.id !== id) {
              return;
            }
            socket.removeEventListener('message', onMessage);
            if ('error' in reply) {
              reject(new Error(`${command.method}: ${JSON.stringify(reply.error)}`));
            } else {
              resolve('result' in reply ? reply.result : undefined);
            }
          };
          socket.addEventListener('message', onMessage);
          socket.send(JSON.stringify({ id, ...command }));
        }),
      );
    }
    return results;
  } finally {
    socket.close();
  }
}

/** A function key press (F1–F12) with optional modifiers, as the keyboard would send it. */
export async function pressFunctionKey(n: number, modifiers: { readonly shift?: boolean; readonly alt?: boolean } = {}): Promise<void> {
  const key = `F${String(n)}`;
  // CDP modifier bits: Alt 1, Shift 8.
  const bits = (modifiers.alt === true ? 1 : 0) | (modifiers.shift === true ? 8 : 0);
  const event = { key, code: key, windowsVirtualKeyCode: 111 + n, nativeVirtualKeyCode: 111 + n, modifiers: bits };
  await send([
    { method: 'Input.dispatchKeyEvent', params: { type: 'rawKeyDown', ...event } },
    { method: 'Input.dispatchKeyEvent', params: { type: 'keyUp', ...event } },
  ]);
}

export async function evaluate(expression: string): Promise<unknown> {
  const [result] = await send([{ method: 'Runtime.evaluate', params: { expression, returnByValue: true } }]);
  return typeof result === 'object' && result !== null && 'result' in result && typeof result.result === 'object' && result.result !== null && 'value' in result.result
    ? result.result.value
    : undefined;
}
