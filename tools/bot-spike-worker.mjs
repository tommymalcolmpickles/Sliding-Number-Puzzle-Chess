// The Web Worker half of the phone speed test (see bot-spike.html). It runs the spike off
// the page's main thread, exactly where a real bot would run.
import { runSpike, describe } from './bot-spike-lib.mjs';

self.onmessage = (e) => {
  try {
    runSpike(() => performance.now(), 200); // warm up
    const result = runSpike(() => performance.now(), e.data.budget || 1000);
    self.postMessage({ ok: true, text: describe(result), result });
  } catch (error) {
    self.postMessage({ ok: false, text: String(error && error.stack || error) });
  }
};
