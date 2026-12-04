// The players' rows beside the board: online, each player's rating and picture (the names
// themselves are set with the status line, js/Renderer.js setPhaseText). Elsewhere the
// rating is hidden and the picture slot is left to the layout (some draw a disc there).
// Only what changed is written.

export function updatePlayerRows(game) {
  const e = game.elements, o = game.opponent;
  for (const [side, ratingEl, avatarEl] of [['w', e.ratingWhite, e.avatarWhite], ['b', e.ratingBlack, e.avatarBlack]]) {
    const rating = typeof o.rating === 'function' ? o.rating(side) : null;
    if (ratingEl && ratingEl.textContent !== (rating || '')) ratingEl.textContent = rating || '';
    if (ratingEl && ratingEl.hidden !== !rating) ratingEl.hidden = !rating;
    const url = typeof o.avatar === 'function' ? o.avatar(side) : null;
    if (avatarEl) setAvatar(avatarEl, url);
  }
}

// A picture in the avatar slot (an <img> inside it), or none
function setAvatar(el, url) {
  const now = el.getAttribute ? el.getAttribute('data-avatar') : null;
  if ((now || null) === (url || null)) return;
  if (el.replaceChildren) el.replaceChildren();
  if (url) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = url;
    el.appendChild(img);
    el.setAttribute('data-avatar', url);
  } else if (el.removeAttribute) el.removeAttribute('data-avatar');
  if (el.classList) el.classList.toggle('has-picture', !!url);
}
