import { LunaAdapter } from './luna/lunaAdapter';

const panel = document.querySelector('main')!;

async function connect(): Promise<void> {
  try {
    const luna = await Luna.connect();
    Luna.bindShortcuts(luna);
    const session = await luna.session({ wait: true });
    const adapter = new LunaAdapter(session);
    session.onDispose(() => adapter.dispose());
    window.addEventListener('pagehide', () => adapter.dispose(), { once: true });
    await adapter.start();
    panel.textContent = 'Drum Programmer loaded. Editing is not available in this build.';
  } catch (error) {
    panel.textContent = error instanceof Luna.NotRunning ? 'Start LUNA and reload.' : String(error);
  }
}

void connect();
