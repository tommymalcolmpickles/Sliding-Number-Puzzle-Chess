// Runs the bot speed spike on this computer.   node tools/bot-spike.mjs [budget in ms]
// To run it on a phone, see tools/bot-spike.html.
import { runSpike, describe } from './bot-spike-lib.mjs';

const budget = Number(process.argv[2]) || 1000;
runSpike(() => performance.now(), 200); // warm up, so the numbers reflect steady speed
console.log(describe(runSpike(() => performance.now(), budget)));
