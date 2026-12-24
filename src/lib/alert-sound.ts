/** Aviso sonoro corto de dos tonos. Si el navegador lo bloquea (aún no se ha tocado la pantalla), no pasa nada. */
export function playAlertSound() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.1, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    gain.connect(ctx.destination);

    // Mi5 y La5, uno detrás del otro
    const tones = [{ frequency: 659.25, start: 0, end: 0.15 }, { frequency: 880, start: 0.1, end: 0.5 }];
    for (const { frequency, start, end } of tones) {
      const tone = ctx.createOscillator();
      tone.type = 'sine';
      tone.frequency.setValueAtTime(frequency, now);
      tone.connect(gain);
      tone.start(now + start);
      tone.stop(now + end);
      // El navegador permite pocos contextos de audio abiertos a la vez
      if (end === 0.5) tone.onended = () => ctx.close();
    }
  } catch {
    // Sin sonido
  }
}
