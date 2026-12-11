/**
 * Rules every automated model call from this repository follows, so that test traffic can never
 * take down the published site: never its project, one call at a time, a hard limit, and nothing more
 * after a refusal.
 */

export interface GuardOptions {
  project: string;
  /** The project the published site depends on: never used for tests. */
  liveProject: string;
  maxCalls: number;
  /** Shortest pause between two calls. */
  minGapMs: number;
}

/** True when a result says the provider refused us (not a quality problem). */
export const providerRefused = (text: string | null | undefined): boolean => /HTTP 40[13]\b/.test(text || '');

export function createGuard({ project, liveProject, maxCalls, minGapMs }: GuardOptions) {
  if (project === liveProject) {
    throw new Error(`"${project}" is the project the live site uses. Run tests on a separate project.`);
  }
  let calls = 0;
  let tooMany = 0;
  let stopped = '';
  let last = 0;
  let queue: Promise<unknown> = Promise.resolve();

  return {
    /**
     * Run one call after the ones before it have finished.
     *
     * :param call: Does the request and returns its HTTP status.
     * :return: Why nothing was sent, or null when the call ran.
     */
    run(call: () => Promise<number>): Promise<string | null> {
      const turn = queue.then(async () => {
        if (stopped) return stopped;
        if (calls >= maxCalls) return `Stopped: the limit of ${maxCalls} calls is reached.`;
        const wait = last + minGapMs - Date.now();
        if (wait > 0) await new Promise((done) => setTimeout(done, wait));
        calls++;
        const status = await call();
        last = Date.now();
        tooMany = status === 429 ? tooMany + 1 : 0;
        if (status === 401 || status === 403) stopped = `Stopped: the provider refused (HTTP ${status}). Nothing more is sent.`;
        else if (tooMany >= 3) stopped = 'Stopped: three "too many requests" in a row. Nothing more is sent.';
        if (stopped) console.error(stopped);
        return null;
      });
      queue = turn.catch(() => {});
      return turn;
    },
  };
}
