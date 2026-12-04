// Sound. Every game event has its own sound, so a player can tell a move from a capture
// from a check without looking. Sound is never required: each one has a visible equivalent.
//
// The files are small mono WAVs in assets/sounds/, built from Kenney's CC0 sounds by
// tools/convert-sounds.mjs (leading silence already removed). Volumes are the starting
// levels chosen on the soundboard. Each layout may have a set of its own, with the same
// names, in assets/sounds/<layout>/ (js/Layouts.js); a sound it lacks comes from Classic's.
const SOUND_FILES = {
  'move-1': 0.34, 'move-2': 0.33,                           // light wood, two takes in turn
  'capture-1': 0.42, 'capture-2': 0.35, 'capture-3': 0.35,  // book thump, three takes in rotation
  check: 0.43,                                              // glass tink, layered on the move
  slide: 0.37,                                              // plate slide, one voice per moving block
  land: 0.57,                                               // chip clack when the blocks seat
  refuse: 0.23,                                             // soft error blip
  prompt: 0.26,                                             // "your choice, please"
  end: 0.75,                                                // neutral jingle: both players share the device
  click: 0.10,                                              // buttons
  reveal: 0.30,                                             // soft "appear": the starting gap is drawn
};

export default class AudioManager {
  /** asset: the host's address for a file (js/platform/); by default, beside the page. */
  constructor({ asset = path => './' + path } = {}) {
    this.asset = asset;
    this.audioContext = null;
    this.buffers = {};
    this.isInitialized = false;
    this.initializing = null;
    this.soundEnabled = true;
    this.moveTake = 0;
    this.captureTake = 0;
    this.set = '';        // '' for Classic's sounds, or a layout's folder
    this.volumeScale = 1; // a set may be recorded louder or softer
  }

  /** Switches to a layout's sounds (folder '' for Classic's), loading them if sound is already on. */
  setSoundSet(folder = '', volumeScale = 1) {
    this.volumeScale = volumeScale;
    if (folder === this.set) return;
    this.set = folder;
    if (this.isInitialized) this.loadAll();
  }

  async loadAll() {
    const set = this.set;
    const fetchOne = async (path) => {
      const response = await fetch(path);
      if (!response.ok) return null;
      return this.audioContext.decodeAudioData(await response.arrayBuffer());
    };
    const loaded = {};
    await Promise.all(Object.keys(SOUND_FILES).map(async (name) => {
      try {
        loaded[name] = (set && await fetchOne(this.asset(`assets/sounds/${set}/${name}.wav`)).catch(() => null)) || await fetchOne(this.asset(`assets/sounds/${name}.wav`));
      } catch (error) {
        // One missing sound must not silence the rest
      }
    }));
    if (set === this.set) Object.assign(this.buffers, loaded); // unless the set changed meanwhile
  }

  // Creates the audio context and loads every sound. Browsers only allow audio after a
  // tap or click, so main.js calls this on the first one; the sounds are then ready
  // before the first move.
  initialize() {
    if (this.isInitialized) return Promise.resolve();
    if (this.initializing) return this.initializing;
    this.initializing = (async () => {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return; // no audio support: stay silent
        this.audioContext = new Ctx();
        await this.loadAll();
        this.isInitialized = true;
      } catch (error) {
        this.isInitialized = false;
      } finally {
        this.initializing = null;
      }
    })();
    return this.initializing;
  }

  // Plays one sound. delayMs schedules it on the audio clock, so layered sounds stay in
  // step. rate changes the pitch slightly (1 = as recorded).
  async play(name, { delayMs = 0, rate = 1, volume = SOUND_FILES[name] } = {}) {
    if (!this.soundEnabled) return;
    if (!this.isInitialized) await this.initialize();
    const buffer = this.buffers[name];
    if (!this.isInitialized || !this.audioContext || !buffer) return;
    try {
      if (this.audioContext.state === 'suspended') await this.audioContext.resume();
      const source = this.audioContext.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      const gain = this.audioContext.createGain();
      gain.gain.value = volume * this.volumeScale;
      source.connect(gain);
      gain.connect(this.audioContext.destination);
      source.start(this.audioContext.currentTime + delayMs / 1000);
    } catch (error) {
      // A sound that fails to play is not worth interrupting the game for
    }
  }

  // A piece was moved. Captures get the heavier sound; castling is two taps (king, then rook).
  playMove({ capture = false, castle = false } = {}) {
    if (capture) {
      this.captureTake = (this.captureTake % 3) + 1;
      this.play(`capture-${this.captureTake}`);
      return;
    }
    this.moveTake = (this.moveTake % 2) + 1;
    this.play(`move-${this.moveTake}`);
    if (castle) {
      this.moveTake = (this.moveTake % 2) + 1;
      this.play(`move-${this.moveTake}`, { delayMs: 70 });
    }
  }

  // The action just played gave check: a bright accent just after its own sound.
  playCheck() {
    this.play('check', { delayMs: 15 });
  }

  // Blocks start to slide: one voice per moving block, 60 ms apart. Each extra voice is
  // pitched a little lower, so identical copies don't blur into each other.
  playSlide(blocks = 1) {
    const rates = [1.0, 0.96, 0.92];
    for (let i = 0; i < blocks; i++) this.play('slide', { delayMs: i * 60, rate: rates[i] || 0.92 });
  }

  // The blocks have arrived.
  playLanding() { this.play('land'); }

  // A new game: the starting gap has just been drawn and its block empties. Not the slide
  // sound, since nothing slides.
  playReveal() { this.play('reveal'); }

  // An action was refused (an illegal or ko-forbidden slide).
  playRefusal() { this.play('refuse'); }

  // A player is asked to choose a promotion piece.
  playPrompt() { this.play('prompt'); }

  // The game is over, by any result. It follows the last action's own sound. outcome: 'win',
  // 'loss' or 'draw' for the player at this device, or null when both players share it. A
  // set may one day have an "end-win" and an "end-loss" (none does yet, so none is fetched:
  // add them to SOUND_FILES with the files); until then every ending has the neutral jingle.
  playEnd(outcome = null) {
    const own = outcome && this.buffers[`end-${outcome}`] ? `end-${outcome}` : 'end';
    this.play(own, { delayMs: 500, volume: SOUND_FILES[own] || SOUND_FILES.end });
  }

  // A button was pressed.
  playClick() { this.play('click'); }

  // Toggle sound on/off
  toggleSound() {
    this.soundEnabled = !this.soundEnabled;
    return this.soundEnabled;
  }

  // Set sound enabled state
  setSoundEnabled(enabled) {
    this.soundEnabled = enabled;
  }

  // Get sound enabled state
  getSoundEnabled() {
    return this.soundEnabled;
  }

  // Resume audio context (required by browsers for HTTPS sites)
  async resume() {
    if (this.audioContext && this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
      } catch (error) {
        // Failed to resume audio context
      }
    }
  }
}
