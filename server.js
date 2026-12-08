import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Server } from 'socket.io';

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  path: '/socket.io',
  cors: { origin: true, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 1e5,
});

const PORT = process.env.PORT || 3001;
const CONTINENTS = new Set([
  'Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania', 'Antarctica'
]);

// In-memory queue only. No account, chat history, country, or IP geolocation is stored by this app.
const waiting = new Set();

function cleanProfile(input = {}) {
  const showContinent = input.showContinent === true;
  const requested = typeof input.continent === 'string' ? input.continent : '';
  return {
    showContinent,
    continent: showContinent && CONTINENTS.has(requested) ? requested : null,
  };
}

function publicProfile(profile) {
  return profile?.showContinent && profile.continent
    ? { continent: profile.continent }
    : { continent: null };
}

function removeFromWaiting(socket) {
  waiting.delete(socket.id);
}

function leaveCurrentChat(socket, notifyPartner = true) {
  const partnerId = socket.data.partnerId;
  const roomId = socket.data.roomId;
  socket.data.partnerId = null;
  socket.data.roomId = null;
  if (!partnerId) return null;

  const partner = io.sockets.sockets.get(partnerId);
  if (partner && partner.data.partnerId === socket.id) {
    partner.data.partnerId = null;
    partner.data.roomId = null;
    if (roomId) partner.leave(roomId);
    if (notifyPartner) partner.emit('stranger-left');
  }
  if (roomId) socket.leave(roomId);
  return partnerId;
}

function canPair(socket, candidate) {
  if (!candidate || candidate.id === socket.id) return false;
  if (!candidate.connected || candidate.data.partnerId) return false;
  const aBlocked = socket.data.blockedIds;
  const bBlocked = candidate.data.blockedIds;
  return !aBlocked.has(candidate.id) && !bBlocked.has(socket.id);
}

function tryMatch(socket) {
  if (!socket.connected || socket.data.partnerId) return;

  for (const candidateId of waiting) {
    const candidate = io.sockets.sockets.get(candidateId);
    if (!canPair(socket, candidate)) continue;

    waiting.delete(candidate.id);
    waiting.delete(socket.id);

    const roomId = `room-${socket.id}-${candidate.id}`;
    socket.data.partnerId = candidate.id;
    candidate.data.partnerId = socket.id;
    socket.data.roomId = roomId;
    candidate.data.roomId = roomId;
    socket.join(roomId);
    candidate.join(roomId);

    socket.emit('matched', { stranger: publicProfile(candidate.data.profile) });
    candidate.emit('matched', { stranger: publicProfile(socket.data.profile) });
    return;
  }

  waiting.add(socket.id);
  socket.emit('searching');
}

io.on('connection', (socket) => {
  socket.data.partnerId = null;
  socket.data.roomId = null;
  socket.data.profile = cleanProfile();
  socket.data.blockedIds = new Set();
  socket.data.messageTimes = [];

  socket.on('find-stranger', (input) => {
    removeFromWaiting(socket);
    leaveCurrentChat(socket);
    socket.data.profile = cleanProfile(input);
    tryMatch(socket);
  });

  socket.on('send-message', (payload) => {
    const partnerId = socket.data.partnerId;
    if (!partnerId || typeof payload?.text !== 'string') return;

    const text = payload.text.trim();
    if (!text || text.length > 2000) return;

    const now = Date.now();
    socket.data.messageTimes = socket.data.messageTimes.filter((time) => now - time < 10000);
    if (socket.data.messageTimes.length >= 12) {
      socket.emit('chat-error', 'Please slow down before sending another message.');
      return;
    }
    socket.data.messageTimes.push(now);

    const partner = io.sockets.sockets.get(partnerId);
    if (!partner || partner.data.partnerId !== socket.id) return;
    partner.emit('new-message', { text, sentAt: now });
    socket.emit('message-sent', { text, sentAt: now });
  });

  socket.on('next-stranger', (input) => {
    removeFromWaiting(socket);
    leaveCurrentChat(socket);
    socket.data.profile = cleanProfile(input);
    tryMatch(socket);
  });

  socket.on('leave-chat', () => {
    removeFromWaiting(socket);
    leaveCurrentChat(socket);
    socket.emit('left-chat');
  });

  socket.on('block-stranger', (input) => {
    removeFromWaiting(socket);
    const blockedId = leaveCurrentChat(socket);
    if (blockedId) socket.data.blockedIds.add(blockedId);
    socket.data.profile = cleanProfile(input);
    socket.emit('stranger-blocked');
  });

  socket.on('disconnect', () => {
    removeFromWaiting(socket);
    leaveCurrentChat(socket);
  });
});

// Serve the production frontend from the same origin as Socket.IO.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distPath = path.join(__dirname, 'client', 'dist');
app.use(express.static(distPath));
app.get('*', (_req, res) => {
  res.sendFile(path.join(distPath, 'index.html'), (error) => {
    if (error) res.status(404).send('Frontend not built. Run npm run build first.');
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Orbit server running at http://localhost:${PORT}`);
});
