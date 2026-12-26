// Stand-in for a panel on the website: answers the editor's /api/... requests in
// the browser while no panel is connected. Saved scenes and the scene library are
// kept in localStorage, and a scene test plays in the pixel grid of the page.
// app.js loads this file everywhere except on the panel itself, so the firmware
// does not contain it. It shares the global scope of app.js.
(() => {
  const scenesKey = 'pixelitoScenes';
  const libraryKey = 'pixelitoLibrary';
  const maxLibraryEntries = 64; // same limit as kMaxLibraryEntries in src/panel_config.h
  const fadeStepMs = 50; // must match kFadeStepMs in src/panel_config.h
  const textField = document.querySelector('.text-only');
  const ok = { ok: true };
  let staged = [];
  let previewTimer = null;
  let adjustPreview = () => {};

  // ---------------------------------------------------------- storage ----
  function read(key) {
    const stored = localStorage.getItem(key);
    return stored === null ? null : JSON.parse(stored);
  }
  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      throw new Error('this browser has no room for it or does not allow storing data');
    }
  }
  // Adds the default scenes missing in the library (compared by name).
  async function addDefaultScenes(library) {
    const response = await fetch('default-scenes.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    let added = 0;
    for (const { name, ...sceneData } of (await response.json()).scenes) {
      if (library.some(item => item.name === name)) continue;
      addToLibrary(library, name, { frames: [], ...sceneData });
      added += 1;
    }
    return added;
  }
  function addToLibrary(library, name, sceneData) {
    const existing = library.find(item => item.name === name);
    if (existing) {
      existing.scene = sceneData;
      return;
    }
    if (library.length >= maxLibraryEntries) throw new Error('the library is full');
    library.push({ id: library.reduce((highest, item) => Math.max(highest, item.id), -1) + 1, name, scene: sceneData });
  }
  // Like a new panel, a new browser starts with the default scenes.
  async function readLibrary() {
    const stored = read(libraryKey);
    if (stored) return stored;
    const library = [];
    try {
      await addDefaultScenes(library);
      write(libraryKey, library);
    } catch (error) {
      console.warn('Default scenes are not available:', error);
    }
    return library;
  }

  // ---------------------------------------------------------- preview ----
  function showColors(colors) {
    colors.forEach((value, index) => { grid.children[index].style.backgroundColor = value; });
  }
  function mixFrames(from, to, step, steps) {
    const channel = (value, position) => parseInt(value.slice(position, position + 2), 16);
    return from.map((value, index) => `rgb(${[1, 3, 5].map(position =>
      Math.floor((channel(value, position) * (steps - step) + channel(to[index], position) * step + (steps >> 1)) / steps)).join()})`);
  }
  // Loops one scene with the timing of src/scene_renderer.cpp. The position follows
  // from the elapsed time, so late timers skip steps instead of slowing it down.
  function play(sceneData) {
    const frames = sceneData.frames.map(decodeFrame);
    const isText = sceneData.type === 'text';
    const positions = isText ? normalizedText(sceneData.text).length * 6 + 8 : frames.length;
    let position = 0; // at the time `since`, counted in frames or text columns
    let since = performance.now();
    let startedAt = since;
    let shownFrame = 0;
    const currentPosition = now => position + (now - since) / sceneData.delay;
    const tick = () => {
      const now = performance.now();
      const steps = sceneData.type === 'fade' ? Math.max(1, Math.round(sceneData.delay / fadeStepMs)) : 1;
      let step = Math.floor(currentPosition(now) * steps);
      let count = Math.floor(step / steps);
      // Like on the panel, an animation starts over when its duration is up.
      if (!isText && count !== shownFrame && sceneData.duration > minDurationSeconds &&
          sceneData.duration < maxDurationSeconds && now - startedAt >= sceneData.duration * 1000) {
        position = step = count = 0;
        since = startedAt = now;
      }
      shownFrame = count;
      const index = count % positions;
      showColors(isText ? textColors(sceneData, index - 8) // enters on the right
        : steps === 1 ? frames[index]
        : mixFrames(frames[index], frames[(index + 1) % positions], step % steps, steps));
      const nextAt = since + ((step + 1) / steps - position) * sceneData.delay;
      previewTimer = setTimeout(tick, Math.max(1, nextAt - performance.now()));
    };
    // The panel dims the light itself; on the screen that is a power of about 1/2.2.
    const showBrightness = () => { grid.style.filter = `brightness(${(sceneData.brightness / 100) ** (1 / 2.2)})`; };
    adjustPreview = settings => {
      const now = performance.now();
      position = currentPosition(now);
      since = now;
      Object.assign(sceneData, settings);
      showBrightness();
      clearTimeout(previewTimer);
      tick();
    };
    grid.hidden = false;
    textField.style.display = 'none';
    showBrightness();
    tick();
  }
  // Ends the preview, shows the edited frame again and forgets half-sent scenes.
  function stop() {
    staged = [];
    if (previewTimer === null) return;
    clearTimeout(previewTimer);
    previewTimer = null;
    grid.style.filter = '';
    const sceneData = scenes[currentScene];
    grid.hidden = !hasFrames(sceneData);
    textField.style.display = hasFrames(sceneData) ? 'none' : 'flex';
    showColors(activeColors());
  }

  // --------------------------------------------------------- requests ----
  function readSettings(args) {
    return { brightness: Number(args.get('brightness')), delay: Number(args.get('delay')), duration: Number(args.get('duration')) };
  }
  function stagedScene(index) {
    if (!staged[index]) throw new Error('the scene must be staged first');
    return staged[index];
  }
  const handlers = {
    '/api/frame': () => ok,
    '/api/all': () => ok,
    '/api/stop': () => { stop(); return ok; },
    '/api/scenes': () => {
      const saved = read(scenesKey);
      if (!saved) throw new Error('no scenes saved yet');
      return { scenes: saved };
    },
    '/api/store/scene': args => {
      staged[Number(args.get('index'))] = {
        type: args.get('type'), ...readSettings(args), color: `#${args.get('color')}`, text: '', frames: []
      };
      return ok;
    },
    '/api/store/scene/text': args => { stagedScene(args.get('scene')).text += args.get('text'); return ok; },
    '/api/store/scene/frame': args => {
      stagedScene(args.get('scene')).frames[Number(args.get('frame'))] = args.get('colors');
      return ok;
    },
    '/api/store/scenes/commit': args => {
      write(scenesKey, Array.from({ length: Number(args.get('count')) }, (_, index) => stagedScene(index)));
      staged = [];
      return ok;
    },
    '/api/test': () => {
      const sceneData = stagedScene(0);
      stop();
      play(sceneData);
      return ok;
    },
    '/api/test/settings': args => {
      if (previewTimer === null) throw new Error('no scene test is running');
      adjustPreview(readSettings(args));
      return ok;
    },
    '/api/library': async () => ({ scenes: (await readLibrary()).map(({ id, name }) => ({ id, name })) }),
    '/api/library/store': async args => {
      const sceneData = stagedScene(0);
      const library = await readLibrary();
      addToLibrary(library, args.get('name'), sceneData);
      write(libraryKey, library);
      staged = [];
      return ok;
    },
    '/api/library/load': async args => {
      const entry = (await readLibrary()).find(item => item.id === Number(args.get('id')));
      if (!entry) throw new Error('scene not found');
      return entry.scene;
    },
    '/api/library/delete': async args => {
      write(libraryKey, (await readLibrary()).filter(item => item.id !== Number(args.get('id'))));
      return ok;
    },
    '/api/library/restore': async () => {
      const library = await readLibrary();
      const added = await addDefaultScenes(library);
      write(libraryKey, library);
      return { added };
    }
  };
  browserPanel = {
    stop,
    async request(path) {
      const url = new URL(path, 'http://browser');
      const handler = handlers[url.pathname];
      if (!handler) throw new Error('only available on a connected panel');
      return handler(url.searchParams);
    }
  };
})();
