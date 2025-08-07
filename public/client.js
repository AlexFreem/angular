/* global io */
(function () {
  const socket = io();

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  const state = {
    myId: null,
    world: null,
    players: new Map(), // id -> {id, x, y, color, name}
    input: { up: false, down: false, left: false, right: false },
    lastMoveSentAtMs: 0,
    desiredSendHz: 20,
    camera: { x: 0, y: 0 },
    lastFrameTime: performance.now(),
  };

  function resizeCanvasToDisplaySize() {
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const width = Math.floor(window.innerWidth);
    const height = Math.floor(window.innerHeight);
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = width + 'px';
      canvas.style.height = height + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  window.addEventListener('resize', resizeCanvasToDisplaySize);
  resizeCanvasToDisplaySize();

  // Networking
  socket.on('init', ({ me, world, players }) => {
    state.myId = me.id;
    state.world = world;
    state.players.clear();
    for (const p of players) state.players.set(p.id, { ...p });
    if (!state.players.has(me.id)) state.players.set(me.id, { ...me });
  });

  socket.on('player-joined', (p) => {
    state.players.set(p.id, { ...p });
  });

  socket.on('player-left', ({ id }) => {
    state.players.delete(id);
  });

  socket.on('player-moved', ({ id, x, y }) => {
    const p = state.players.get(id);
    if (p) {
      p.x = x;
      p.y = y;
    } else {
      state.players.set(id, { id, x, y, color: '#ccc', name: `Player-${String(id).slice(0, 4)}` });
    }
  });

  // Input
  const keyMap = new Map([
    ['ArrowUp', 'up'], ['KeyW', 'up'],
    ['ArrowDown', 'down'], ['KeyS', 'down'],
    ['ArrowLeft', 'left'], ['KeyA', 'left'],
    ['ArrowRight', 'right'], ['KeyD', 'right']
  ]);
  window.addEventListener('keydown', (e) => {
    const k = keyMap.get(e.code);
    if (k) {
      if (!state.input[k]) {
        state.input[k] = true;
      }
      e.preventDefault();
    }
  }, { passive: false });
  window.addEventListener('keyup', (e) => {
    const k = keyMap.get(e.code);
    if (k) {
      state.input[k] = false;
      e.preventDefault();
    }
  }, { passive: false });

  // Math helpers for isometric projection
  function isoToScreen(x, y, tileW, tileH) {
    return {
      sx: (x - y) * (tileW / 2),
      sy: (x + y) * (tileH / 2)
    };
  }

  function drawDiamond(cx, cy, tileW, tileH, fill, stroke) {
    const halfW = tileW / 2;
    const halfH = tileH / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - halfH);
    ctx.lineTo(cx + halfW, cy);
    ctx.lineTo(cx, cy + halfH);
    ctx.lineTo(cx - halfW, cy);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  // Render loop
  function frame() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - state.lastFrameTime) / 1000); // cap dt
    state.lastFrameTime = now;

    resizeCanvasToDisplaySize();

    // Early out if not ready
    if (!state.world || !state.myId || !state.players.has(state.myId)) {
      requestAnimationFrame(frame);
      return;
    }

    const tileW = state.world.tileWidth;
    const tileH = state.world.tileHeight;

    // Update my player with local prediction
    const me = state.players.get(state.myId);
    const speedTilesPerSec = 6;
    let vx = 0, vy = 0;
    if (state.input.left) vx -= 1;
    if (state.input.right) vx += 1;
    if (state.input.up) vy -= 1;
    if (state.input.down) vy += 1;
    if (vx !== 0 && vy !== 0) {
      // Normalize diagonal
      const inv = 1 / Math.sqrt(2);
      vx *= inv; vy *= inv;
    }

    if (vx !== 0 || vy !== 0) {
      me.x = clamp(me.x + vx * speedTilesPerSec * dt, 0, state.world.width - 1);
      me.y = clamp(me.y + vy * speedTilesPerSec * dt, 0, state.world.height - 1);
    }

    // Throttle move messages to server
    const minIntervalMs = 1000 / state.desiredSendHz;
    if (now - state.lastMoveSentAtMs >= minIntervalMs) {
      state.lastMoveSentAtMs = now;
      socket.emit('move', { x: me.x, y: me.y });
    }

    // Camera centers on me
    const myIso = isoToScreen(me.x, me.y, tileW, tileH);
    const centerX = canvas.width / (window.devicePixelRatio || 1) / 2;
    const centerY = canvas.height / (window.devicePixelRatio || 1) / 2 - 40; // lift a bit
    state.camera.x = centerX - myIso.sx;
    state.camera.y = centerY - myIso.sy;

    // Clear
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw ground tiles (simple checker pattern)
    for (let y = 0; y < state.world.height; y++) {
      for (let x = 0; x < state.world.width; x++) {
        const { sx, sy } = isoToScreen(x, y, tileW, tileH);
        const cx = sx + state.camera.x;
        const cy = sy + state.camera.y;

        // Cull tiles far outside the screen for perf
        if (cx < -tileW || cy < -tileH || cx > canvas.width + tileW || cy > canvas.height + tileH) continue;

        const shade = (x + y) % 2 === 0 ? '#203046' : '#1b283a';
        drawDiamond(cx, cy, tileW, tileH, shade, '#102030');
      }
    }

    // Draw players
    ctx.lineWidth = 1.5;
    for (const p of state.players.values()) {
      const { sx, sy } = isoToScreen(p.x, p.y, tileW, tileH);
      const cx = sx + state.camera.x;
      const cy = sy + state.camera.y - tileH * 0.25; // lift player a bit above ground diamond

      // Body
      drawDiamond(cx, cy, tileW * 0.6, tileH * 0.9, p.color, '#0c1622');

      // Name tag
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(p.name || p.id.slice(0, 4), cx, cy - tileH * 0.7);
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();