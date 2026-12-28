import { LunaAdapter } from './luna/lunaAdapter';
import { MapStore } from './luna/mapStore';
import { mountGrid } from './ui/drumGrid';
import './ui/styles.css';

const status = document.querySelector<HTMLElement>('[role=status]')!;

async function connect(): Promise<void> {
  try {
    const luna = await Luna.connect();
    const { sessions } = luna;
    await sessions.ready();
    const shortcuts = Luna.bindShortcuts(luna);
    let current: Luna.Session | undefined | null = null;
    let dispose: (() => void) | undefined;
    function followSession() {
      const session = sessions.current();
      if (session === current) return;
      dispose?.();
      dispose = undefined;
      current = session;
      status.textContent = session ? 'Loading session…' : 'Waiting for a LUNA session…';
      if (!session) return;
      let disposed = false;
      let adapter: LunaAdapter | undefined;
      let unmount: (() => void) | undefined;
      dispose = () => {
        disposed = true;
        unmount?.();
        void adapter?.dispose();
      };
      void session.ready().then(async () => {
        if (disposed) return;
        adapter = new LunaAdapter(session, luna);
        await adapter.start();
        if (!disposed) unmount = mountGrid(adapter, status, new MapStore(luna));
      }).catch(error => { if (!disposed) status.textContent = String(error); });
    }
    const stopFocus = sessions.focused.onChange(followSession);
    const stopList = sessions.onChange(followSession);
    window.addEventListener('pagehide', () => {
      stopFocus();
      stopList();
      shortcuts.dispose();
      dispose?.();
    }, { once: true });
    followSession();
  } catch (error) {
    status.textContent = error instanceof Luna.NotRunning ? 'Start LUNA and reload.' : String(error);
  }
}

void connect();
