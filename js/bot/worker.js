// The bot thinks here, in a Web Worker, so the page stays responsive while it searches.
// It receives a position and a level, and posts back the action it chose.
import { chooseAction } from './engine.js';
import { RULESETS } from '../rules/record.js';

self.onmessage = (event) => {
  const { id, position, level, rulesId, history } = event.data;
  const result = chooseAction(position, { level, rules: RULESETS[rulesId], history, now: () => performance.now() });
  self.postMessage({ id, action: result && result.action, score: result ? result.score : 0, depth: result ? result.depth : 0 });
};
