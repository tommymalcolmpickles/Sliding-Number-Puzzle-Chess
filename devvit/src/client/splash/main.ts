// The inline view's entry. Kept apart from the game bundle: only the splash, the API wrapper
// and Reddit's client effects load here.
import './splash.css';
import { devvitPlatform, httpApi } from '../api';
import { renderSplash } from './splash';

const splash = renderSplash(document.getElementById('splash')!, { api: httpApi(), platform: devvitPlatform(), now: () => Date.now() });
void splash.refresh();

// Back from the expanded view (Reddit returns focus to the inline one): the counts may have changed
let last = Date.now();
window.addEventListener('focus', () => {
  if (Date.now() - last < 5_000) return;
  last = Date.now();
  void splash.refresh();
});
