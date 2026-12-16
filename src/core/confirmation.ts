export function leadingAction<A extends unknown[], T>(run: (...args: A) => T) {
  let previous = -Infinity;
  return (...args: A) => {
    const now = Date.now();
    const repeat = now - previous < 3000;
    previous = now;
    if (!repeat) return run(...args);
  };
}

export class ConfirmationPort<A extends unknown[]> {
  constructor(private readonly ask: (...args: A) => Promise<unknown>) {}
  confirm = async (
    check: () => boolean,
    args: A,
    submit: () => Promise<unknown>,
  ): Promise<'cancelled' | 'completed' | 'failed' | 'stale'> => {
    try {
      const decision = await this.ask(...args);
      if (decision === false || decision === 'cancel' || decision === 'close')
        return 'cancelled';
      if (!check()) return 'stale';
      if (decision !== true && decision !== 'confirm') return 'failed';
    } catch (error) {
      return error === 'cancel' || error === 'close' ? 'cancelled' : 'failed';
    }
    try {
      await submit();
      return 'completed';
    } catch {
      return 'failed';
    }
  };
}
