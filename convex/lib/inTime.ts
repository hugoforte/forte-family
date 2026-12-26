// What some work gives, or an error once it has taken so many milliseconds. Work
// that can be stopped then listens to `stop`; other work goes on, and nobody
// hears of it any more.
export async function inTime<T>(ms: number, late: () => Error, work: (stop: AbortSignal) => Promise<T>): Promise<T> {
  const control = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(late());
      control.abort();
    }, ms);
  });
  try {
    return await Promise.race([work(control.signal), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}
