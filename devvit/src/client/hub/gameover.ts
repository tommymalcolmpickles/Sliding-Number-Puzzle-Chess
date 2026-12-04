// The buttons for the end of an online game, for the game code to place on its end card:
// Rematch, Share as post, Share as comment, New opponent.
//
//   const actions = hub.gameOverActions({ game, userId, onRematch: id => startOnline(id) });
//   endCard.append(actions.el);
//   on every game message: actions.update(msg.game, msg.event, msg.from);
import { errorText, type Services } from '../api';
import type { GameEvent, GameSnapshot, Side, TimeControl } from '../../shared/game';
import * as I from '../splash/icons';
import { btn, busy, h } from './ui';

export interface GameOverOptions {
  services: Services;
  game: GameSnapshot;
  userId: string;
  /** The post the game was played from, for "Share as comment" (the server may choose otherwise) */
  postId?: string;
  /** Both agreed: start the new game */
  onRematch(gameId: string): void;
  onNewOpponent(tc: TimeControl, rated: boolean): void;
  /** Where messages go (the game's own toast); the platform's toast if not given */
  toast?(text: string): void;
}

export interface GameOverActions {
  el: HTMLElement;
  update(game: GameSnapshot, event?: GameEvent, from?: Side): void;
}

export function gameOverActions(o: GameOverOptions): GameOverActions {
  const { services } = o;
  const toast = o.toast || ((t: string) => services.platform.toast(t));
  let game = o.game;
  const mySide: Side = game.white.id === o.userId ? 'w' : 'b';
  let rematch: 'none' | 'offered' | 'received' | 'declined' = 'none';
  let shared = false;

  const el = h('div', { class: 'hub-gameover' });
  const status = h('p', { class: 'hub-gameover-status', role: 'status', 'aria-live': 'polite' });

  function render(): void {
    const rows: HTMLElement[] = [];
    if (rematch === 'received') {
      rows.push(h('div', { class: 'hub-gameover-pair' },
        btn('Accept rematch', e => void act(e.currentTarget as HTMLButtonElement, 'accept'), { primary: true, icon: I.refresh }),
        btn('Decline', e => void act(e.currentTarget as HTMLButtonElement, 'decline'))));
    } else {
      const label = rematch === 'offered' ? 'Rematch offered' : rematch === 'declined' ? 'Rematch declined' : 'Rematch';
      const b = btn(label, e => void act(e.currentTarget as HTMLButtonElement, 'offer'), { primary: true, icon: I.refresh, disabled: rematch !== 'none' || !!game.rematch });
      rows.push(b);
    }
    rows.push(h('div', { class: 'hub-gameover-pair' },
      btn('Share as post', e => void share(e.currentTarget as HTMLButtonElement, 'post'), { icon: I.share, disabled: shared }),
      btn('Share as comment', e => void share(e.currentTarget as HTMLButtonElement, 'comment'), { icon: I.comment })));
    rows.push(btn('New opponent', () => o.onNewOpponent(game.mode === 'live' ? game.tc : '5+5', game.rated), { icon: I.bolt }));
    el.replaceChildren(...rows, status);
  }

  async function act(button: HTMLButtonElement, action: 'offer' | 'accept' | 'decline'): Promise<void> {
    await busy(button, async () => {
      try {
        const r = await services.api.rematch(game.id, action);
        if (r.gameId) { o.onRematch(r.gameId); return; }
        rematch = action === 'offer' ? 'offered' : action === 'decline' ? 'declined' : rematch;
        status.textContent = action === 'offer' ? 'Waiting for your opponent to answer.' : '';
      } catch (e) { status.textContent = errorText(e); }
    });
    render();
  }

  async function share(button: HTMLButtonElement, where: 'post' | 'comment'): Promise<void> {
    await busy(button, async () => {
      try {
        if (where === 'post') {
          const r = await services.api.sharePost(game.id);
          shared = true;
          status.replaceChildren(r.already ? 'You shared this game already. ' : 'Posted. ', h('button', { type: 'button', class: 'hub-link', onclick: () => services.platform.navigate(r.url) }, 'Open the post'));
        } else {
          await services.api.shareComment({ gameId: game.id, ...(o.postId ? { postId: o.postId } : {}) });
          status.textContent = 'Comment posted.';
          toast('Comment posted');
        }
      } catch (e) { status.textContent = errorText(e); }
    });
    if (where === 'post') render();
  }

  render();
  return {
    el,
    update(next, event, from) {
      if (next.id === game.id && next.v >= game.v) game = next;
      if (game.rematch) { o.onRematch(game.rematch); return; }
      if (event === 'rematch-offer' && from && from !== mySide && rematch !== 'offered') { rematch = 'received'; status.textContent = 'Your opponent wants a rematch.'; }
      if (event === 'rematch-offer' && from && from !== mySide && rematch === 'offered') { /* both offered: the server pairs them and sends 'rematch' */ }
      render();
    },
  };
}
