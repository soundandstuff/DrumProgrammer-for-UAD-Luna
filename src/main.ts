const panel = document.querySelector('main')!;

async function connect(): Promise<void> {
  try {
    const luna = await Luna.connect();
    Luna.bindShortcuts(luna);
    panel.textContent = 'Drum Programmer loaded. Editing is not available in this build.';
  } catch (error) {
    panel.textContent = error instanceof Luna.NotRunning ? 'Start LUNA and reload.' : String(error);
  }
}

void connect();
