// Tiny authoritative-ish WebSocket server for the open-world game.
// Tracks connected players, relays movement, and broadcasts chat.
//
// Run locally:  npm run server   (listens on ws://localhost:8080)
// Deploy: any Node host that allows WebSockets (Render, Fly, Railway). It reads
// PORT from the environment so those platforms work out of the box.

import { WebSocketServer } from 'ws';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const MIME = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.json':'application/json','.ico':'image/x-icon','.woff2':'font/woff2'};
const httpServer = http.createServer((req,res)=>{
  let urlPath = decodeURIComponent(new URL(req.url,'http://x').pathname);
  if(urlPath==='/') urlPath='/index.html';
  const file = path.join(DIST, urlPath);
  if(!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()){
    const idx=path.join(DIST,'index.html');
    if(fs.existsSync(idx)){res.writeHead(200,{'Content-Type':'text/html'});return res.end(fs.readFileSync(idx));}
    res.writeHead(404);return res.end('not found');
  }
  res.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'application/octet-stream','Cache-Control':urlPath==='/index.html'?'no-cache':'public, max-age=31536000, immutable'});
  res.end(fs.readFileSync(file));
});

const PORT = process.env.PORT || 8080;
const wss = new WebSocketServer({ server: httpServer });
httpServer.listen(PORT, '0.0.0.0');

// id -> { ws, name, x, z, facing, color }
const players = new Map();
let nextId = 1;

// A few distinct avatar body colors handed out round-robin so players differ.
const COLORS = [0x3366cc, 0xcc4444, 0x44aa55, 0xcc8833, 0x9b59b6, 0x16a0a0];

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

// Send to everyone except optionally one socket.
function broadcast(msg, exceptId = null) {
  const data = JSON.stringify(msg);
  for (const [id, p] of players) {
    if (id !== exceptId && p.ws.readyState === p.ws.OPEN) p.ws.send(data);
  }
}

wss.on('connection', (ws) => {
  const id = nextId++;
  const player = {
    ws,
    name: `Guest-${id}`,
    x: 0, z: 0, facing: 0,
    color: COLORS[id % COLORS.length],
  };
  players.set(id, player);

  // 1) Tell the newcomer their id + color, and the roster of everyone already here.
  send(ws, {
    type: 'welcome',
    id,
    color: player.color,
    players: [...players]
      .filter(([pid]) => pid !== id)
      .map(([pid, p]) => ({ id: pid, name: p.name, x: p.x, z: p.z, facing: p.facing, color: p.color })),
  });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {
      case 'join': {
        // Player announced their chosen name → tell everyone they arrived.
        player.name = String(msg.name || player.name).slice(0, 20);
        broadcast({
          type: 'spawn',
          id, name: player.name, x: player.x, z: player.z,
          facing: player.facing, color: player.color,
        }, id);
        broadcast({ type: 'system', text: `${player.name} joined` }, id);
        break;
      }
      case 'move': {
        player.x = msg.x; player.z = msg.z; player.facing = msg.facing;
        broadcast({ type: 'move', id, x: msg.x, z: msg.z, facing: msg.facing }, id);
        break;
      }
      case 'chat': {
        const text = String(msg.text || '').slice(0, 200);
        if (text.trim()) {
          broadcast({ type: 'chat', id, name: player.name, text });
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ type: 'leave', id });
    broadcast({ type: 'system', text: `${player.name} left` });
  });
});

console.log(`Game server listening on http://0.0.0.0:${PORT} (ws same port)`);
