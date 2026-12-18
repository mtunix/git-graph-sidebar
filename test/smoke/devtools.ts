/** Chrome DevTools Protocol access to the workbench window and the view; smoke.mjs opens the port. Extension tests can't press keys. */

function devtoolsPort(): string {
  const port = process.env['GGS_DEVTOOLS_PORT'];
  if (port === undefined) {
    throw new Error('GGS_DEVTOOLS_PORT is not set; run through scripts/smoke.mjs.');
  }
  return port;
}

/** The workbench window, or the frame hosting this extension's webview. */
type Target = 'workbench' | 'webview';

async function socketUrl(target: Target): Promise<string> {
  const [type, urlPart] = target === 'workbench' ? ['page', 'workbench'] : ['iframe', 'extensionId=mtunix.git-graph-sidebar'];
  const targets: unknown = await (await fetch(`http://127.0.0.1:${devtoolsPort()}/json/list`)).json();
  const candidates: readonly unknown[] = Array.isArray(targets) ? targets : [];
  for (const candidate of candidates) {
    if (
      typeof candidate === 'object' &&
      candidate !== null &&
      'type' in candidate &&
      candidate.type === type &&
      'url' in candidate &&
      typeof candidate.url === 'string' &&
      candidate.url.includes(urlPart) &&
      'webSocketDebuggerUrl' in candidate &&
      typeof candidate.webSocketDebuggerUrl === 'string'
    ) {
      return candidate.webSocketDebuggerUrl;
    }
  }
  throw new Error(`No ${target} among DevTools targets: ${JSON.stringify(targets)}`);
}

/** Sends `commands` in order, each after the previous one's reply; returns the replies' results. */
async function send(commands: readonly { readonly method: string; readonly params: object }[], target: Target = 'workbench'): Promise<unknown[]> {
  const socket = new WebSocket(await socketUrl(target));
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

interface KeyModifiers {
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly ctrl?: boolean;
}

/** A function key press (F1–F12) with optional modifiers, as the keyboard would send it. */
export function pressFunctionKey(n: number, modifiers: KeyModifiers = {}): Promise<void> {
  return pressKey(`F${String(n)}`, `F${String(n)}`, 111 + n, modifiers);
}

const NAMED_KEYS = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27 } as const;

/** An unmodified arrow, Enter or Escape key press. */
export function pressNamedKey(key: keyof typeof NAMED_KEYS): Promise<void> {
  return pressKey(key, key, NAMED_KEYS[key]);
}

/** Enter with the text it types: a focused button activates on its keypress. */
export function pressEnter(): Promise<void> {
  return pressKey('Enter', 'Enter', NAMED_KEYS.Enter, {}, '\r');
}

/** A key press as the keyboard would send it; `key`, `code` and `keyCode` as in a DOM KeyboardEvent. Types `text`, if any. */
export async function pressKey(key: string, code: string, keyCode: number, modifiers: KeyModifiers = {}, text?: string): Promise<void> {
  // CDP modifier bits: Alt 1, Ctrl 2, Shift 8.
  const bits = (modifiers.alt === true ? 1 : 0) | (modifiers.ctrl === true ? 2 : 0) | (modifiers.shift === true ? 8 : 0);
  const event = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers: bits };
  await send([
    { method: 'Input.dispatchKeyEvent', params: text === undefined ? { type: 'rawKeyDown', ...event } : { type: 'keyDown', ...event, text } },
    { method: 'Input.dispatchKeyEvent', params: { type: 'keyUp', ...event } },
  ]);
}

/** Raises the workbench window; the window manager may open a new window without the focus, behind the active one. */
export async function bringWindowToFront(): Promise<void> {
  await send([{ method: 'Page.bringToFront', params: {} }]);
}

/** A left click at workbench window coordinates, as the mouse would send it. */
export async function clickAt(x: number, y: number): Promise<void> {
  const event = { x, y, button: 'left', clickCount: 1 };
  await send([
    { method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x, y } },
    { method: 'Input.dispatchMouseEvent', params: { type: 'mousePressed', ...event } },
    { method: 'Input.dispatchMouseEvent', params: { type: 'mouseReleased', ...event } },
  ]);
}

export async function evaluate(expression: string, target: Target = 'workbench'): Promise<unknown> {
  const [result] = await send([{ method: 'Runtime.evaluate', params: { expression, returnByValue: true } }], target);
  return typeof result === 'object' && result !== null && 'result' in result && typeof result.result === 'object' && result.result !== null && 'value' in result.result
    ? result.result.value
    : undefined;
}

/** Evaluates `expression` with the view's document bound to `view`; undefined until the view has loaded. */
export function evaluateInView(expression: string): Promise<unknown> {
  // The webview target is VS Code's host page; the view's document is its same-origin `active-frame`.
  return evaluate(`(view => view && (${expression}))(document.getElementById('active-frame')?.contentDocument)`, 'webview');
}
