import { LunaAdapter } from './luna/lunaAdapter';
import { MapStore } from './luna/mapStore';
import { mountGrid } from './ui/drumGrid';
import './ui/styles.css';

const status = document.querySelector<HTMLElement>('[role=status]')!;

async function connect(): Promise<void> {
  try {
    const luna = await Luna.connect();
    const session = await luna.session({ wait: true });
    const shortcuts = Luna.bindShortcuts(luna);
    const adapter = new LunaAdapter(session, luna);
    let disposed = false;
    let unmount: (() => void) | undefined;
    function dispose() {
      disposed = true;
      window.removeEventListener('pagehide', dispose);
      shortcuts.dispose();
      unmount?.();
      void adapter.dispose();
      status.textContent = 'Session closed. Reload to reconnect.';
    }
    session.onDispose(dispose);
    window.addEventListener('pagehide', dispose);
    await adapter.start();
    if (!disposed) unmount = mountGrid(adapter, status, new MapStore(luna));
  } catch (error) {
    status.textContent = error instanceof Luna.NotRunning ? 'Start LUNA and reload.' : String(error);
  }
}

void connect();
