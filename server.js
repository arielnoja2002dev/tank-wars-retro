const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const INDEX_PATH = path.join(__dirname, 'index.html');

// Room storage: code -> { code, mode, maxPlayers, mapIndex, battleGoal, hostId, started, players: Map<clientId, playerObj> }
const rooms = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function serializeRoom(room) {
  return {
    code: room.code,
    mode: room.mode,
    maxPlayers: room.maxPlayers,
    mapIndex: room.mapIndex,
    battleGoal: room.battleGoal,
    hostId: room.hostId,
    started: room.started,
    players: Array.from(room.players.values())
  };
}

function broadcastToRoom(room, payload, excludeWs = null) {
  const raw = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1 && client.roomCode === room.code && client !== excludeWs) {
      client.send(raw);
    }
  }
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', activeRooms: rooms.size, clients: wss ? wss.clients.size : 0 }));
    return;
  }

  if (urlPath === '/' || urlPath === '/index.html') {
    fs.readFile(INDEX_PATH, (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Error loading index.html');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(data);
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

const wss = new WebSocketServer({ server });

function leaveCurrentRoom(ws) {
  if (!ws.roomCode) return;
  const room = rooms.get(ws.roomCode);
  ws.roomCode = null;
  if (!room) return;

  // Remove this network client and any local P2 attached to this client
  for (const [pid, p] of room.players.entries()) {
    if (p.ownerClientId === ws.clientId) {
      room.players.delete(pid);
    }
  }

  // If no human network clients remain, clean up the room
  const humanClients = Array.from(wss.clients).filter(c => c.readyState === 1 && c.roomCode === room.code);
  if (humanClients.length === 0 || room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }

  // Promote a new host if the host left
  if (room.hostId === ws.clientId) {
    const nextHost = humanClients[0];
    room.hostId = nextHost.clientId;
    for (const p of room.players.values()) {
      if (p.ownerClientId === nextHost.clientId && !p.isLocalP2 && !p.isBot) {
        p.isHost = true;
      } else {
        p.isHost = false;
      }
    }
  }

  broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
}

wss.on('connection', (ws) => {
  ws.clientId = 'c_' + Math.random().toString(36).slice(2, 10);
  ws.roomCode = null;
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.send(JSON.stringify({ type: 'welcome', clientId: ws.clientId }));

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.type) {
      case 'ping': {
        ws.send(JSON.stringify({ type: 'pong', t: msg.t || Date.now() }));
        break;
      }

      case 'create_room': {
        leaveCurrentRoom(ws);
        const mode = msg.mode === 'battle' ? 'battle' : 'coop';
        const maxPlayers = mode === 'battle' ? 8 : 4;
        const code = generateRoomCode();
        const playerId = ws.clientId;

        const room = {
          code,
          mode,
          maxPlayers,
          mapIndex: Number.isInteger(msg.mapIndex) ? msg.mapIndex : 0,
          battleGoal: msg.battleGoal || 'survival',
          hostId: ws.clientId,
          started: false,
          players: new Map()
        };

        room.players.set(playerId, {
          id: playerId,
          ownerClientId: ws.clientId,
          name: (msg.name || 'PLAYER 1').slice(0, 12),
          colorIndex: Number.isInteger(msg.colorIndex) ? msg.colorIndex : 0,
          chassis: msg.chassis || 'standard',
          upgrades: msg.upgrades || { cannon: 1, engine: 1, reload: 1, armor: 1 },
          isHost: true,
          isBot: false,
          isLocalP2: false
        });

        rooms.set(code, room);
        ws.roomCode = code;
        ws.send(JSON.stringify({ type: 'room_joined', clientId: ws.clientId, room: serializeRoom(room) }));
        break;
      }

      case 'join_room': {
        const code = (msg.code || '').toUpperCase().trim();
        const room = rooms.get(code);
        if (!room) {
          ws.send(JSON.stringify({ type: 'error', message: 'Room not found. Check the 4-letter code.' }));
          return;
        }
        if (room.started) {
          ws.send(JSON.stringify({ type: 'error', message: 'Match already in progress in that room.' }));
          return;
        }
        if (room.players.size >= room.maxPlayers) {
          ws.send(JSON.stringify({ type: 'error', message: 'Room is full (' + room.maxPlayers + '/' + room.maxPlayers + ').' }));
          return;
        }

        leaveCurrentRoom(ws);
        const usedColors = new Set(Array.from(room.players.values()).map(p => p.colorIndex));
        let chosenColor = Number.isInteger(msg.colorIndex) ? msg.colorIndex : 1;
        if (usedColors.has(chosenColor)) {
          for (let i = 0; i < 8; i++) {
            if (!usedColors.has(i)) { chosenColor = i; break; }
          }
        }

        room.players.set(ws.clientId, {
          id: ws.clientId,
          ownerClientId: ws.clientId,
          name: (msg.name || 'GUEST').slice(0, 12),
          colorIndex: chosenColor,
          chassis: msg.chassis || 'standard',
          upgrades: msg.upgrades || { cannon: 1, engine: 1, reload: 1, armor: 1 },
          isHost: false,
          isBot: false,
          isLocalP2: false
        });

        ws.roomCode = code;
        ws.send(JSON.stringify({ type: 'room_joined', clientId: ws.clientId, room: serializeRoom(room) }));
        broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) }, ws);
        break;
      }

      case 'leave_room': {
        leaveCurrentRoom(ws);
        break;
      }

      case 'update_lobby': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;

        // Host can update mapIndex, battleGoal, bots, or kick
        if (room.hostId === ws.clientId) {
          if (Number.isInteger(msg.mapIndex)) room.mapIndex = msg.mapIndex;
          if (msg.battleGoal) room.battleGoal = msg.battleGoal;

          if (msg.addBot && room.players.size < room.maxPlayers) {
            const usedColors = new Set(Array.from(room.players.values()).map(p => p.colorIndex));
            let colorIdx = 0;
            for (let i = 0; i < 8; i++) { if (!usedColors.has(i)) { colorIdx = i; break; } }
            const botId = 'bot_' + Math.random().toString(36).slice(2, 8);
            const botNum = Array.from(room.players.values()).filter(p => p.isBot).length + 1;
            room.players.set(botId, {
              id: botId,
              ownerClientId: ws.clientId,
              name: 'CPU-' + botNum,
              colorIndex: colorIdx,
              chassis: ['standard', 'scout', 'heavy', 'sniper'][botNum % 4],
              upgrades: { cannon: 2, engine: 2, reload: 2, armor: 2 },
              isHost: false,
              isBot: true,
              isLocalP2: false
            });
          }

          if (msg.removePlayerId && msg.removePlayerId !== ws.clientId) {
            const target = room.players.get(msg.removePlayerId);
            if (target) {
              room.players.delete(msg.removePlayerId);
              if (!target.isBot && !target.isLocalP2) {
                for (const c of wss.clients) {
                  if (c.clientId === target.ownerClientId) {
                    c.roomCode = null;
                    c.send(JSON.stringify({ type: 'kicked', message: 'Removed from room by host.' }));
                  }
                }
              }
            }
          }
        }

        // Any player can add/remove their own Local P2
        if (msg.addLocalP2 && room.players.size < room.maxPlayers) {
          const p2Id = ws.clientId + '_p2';
          if (!room.players.has(p2Id)) {
            const usedColors = new Set(Array.from(room.players.values()).map(p => p.colorIndex));
            let colorIdx = 1;
            for (let i = 0; i < 8; i++) { if (!usedColors.has(i)) { colorIdx = i; break; } }
            room.players.set(p2Id, {
              id: p2Id,
              ownerClientId: ws.clientId,
              name: 'LOCAL P2',
              colorIndex: colorIdx,
              chassis: 'standard',
              upgrades: { cannon: 1, engine: 1, reload: 1, armor: 1 },
              isHost: false,
              isBot: false,
              isLocalP2: true
            });
          }
        }

        if (msg.updateSelf) {
          const self = room.players.get(ws.clientId);
          if (self) {
            if (msg.updateSelf.name) self.name = msg.updateSelf.name.slice(0, 12);
            if (Number.isInteger(msg.updateSelf.colorIndex)) self.colorIndex = msg.updateSelf.colorIndex;
            if (msg.updateSelf.chassis) self.chassis = msg.updateSelf.chassis;
            if (msg.updateSelf.upgrades) self.upgrades = msg.updateSelf.upgrades;
          }
        }

        broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
        break;
      }

      case 'start_game': {
        const room = rooms.get(ws.roomCode);
        if (!room || room.hostId !== ws.clientId) return;
        room.started = true;
        broadcastToRoom(room, {
          type: 'game_started',
          room: serializeRoom(room),
          seed: Date.now()
        });
        break;
      }

      case 'return_lobby': {
        const room = rooms.get(ws.roomCode);
        if (!room || room.hostId !== ws.clientId) return;
        room.started = false;
        broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
        break;
      }

      case 'state_sync':
      case 'game_event': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        msg.senderId = ws.clientId;
        broadcastToRoom(room, msg, ws);
        break;
      }
    }
  });

  ws.on('close', () => {
    leaveCurrentRoom(ws);
  });
});

// Keep Render WebSocket connections alive with 25-second ping/pong heartbeat
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      leaveCurrentRoom(ws);
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`Tank 1990 Multiplayer DVD Server running on port ${PORT}`);
});
