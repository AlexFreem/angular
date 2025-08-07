const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const WORLD = {
  width: 50,
  height: 50,
  tileWidth: 64,
  tileHeight: 32
};

/** @type {Map<string, {id:string, x:number, y:number, color:string, name:string}>} */
const players = new Map();

function randomSpawn() {
  return {
    x: Math.floor(Math.random() * WORLD.width),
    y: Math.floor(Math.random() * WORLD.height)
  };
}

function randomColor() {
  const hue = Math.floor(Math.random() * 360);
  return `hsl(${hue} 80% 55%)`;
}

io.on('connection', (socket) => {
  const spawn = randomSpawn();
  const player = {
    id: socket.id,
    x: spawn.x,
    y: spawn.y,
    color: randomColor(),
    name: `Player-${socket.id.slice(0, 4)}`
  };

  players.set(socket.id, player);

  // Send initial world and players to the new client
  socket.emit('init', {
    me: player,
    world: WORLD,
    players: Array.from(players.values())
  });

  // Announce new player to everyone else
  socket.broadcast.emit('player-joined', player);

  // Handle client movement updates (naive authoritative server)
  socket.on('move', (pos) => {
    try {
      if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') return;
      const p = players.get(socket.id);
      if (!p) return;

      const clampedX = Math.max(0, Math.min(WORLD.width - 1, pos.x));
      const clampedY = Math.max(0, Math.min(WORLD.height - 1, pos.y));

      p.x = clampedX;
      p.y = clampedY;

      // Broadcast to others (no echo to mover)
      socket.broadcast.emit('player-moved', { id: p.id, x: p.x, y: p.y });
    } catch (_) {
      // ignore
    }
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
    socket.broadcast.emit('player-left', { id: socket.id });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Isometric multiplayer server listening on http://localhost:${PORT}`);
});