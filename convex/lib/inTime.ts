// What some work gives, or an error once it has taken so many milliseconds. `stop`
// tells the work that it is over, whichever way: a request that listens to it ends
// with it, also one whose answer was only read in part. Work that does not listen
// goes on, and nobody hears of it any more.
export async function inTime<T>(ms: number, late: () => Error, work: (stop: AbortSignal) => Promise<T>): Promise<T> {
  const control = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(late()), ms);
  });
  try {
    return await Promise.race([work(control.signal), tooLate]);
  } finally {
    clearTimeout(timer);
    control.abort();
  }
}
