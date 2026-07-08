const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const { MatchManager } = require("./matchManager");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }, // tighten this to your app's domain before real launch
});

const matches = new MatchManager();

app.get("/health", (req, res) => res.json({ ok: true }));

function broadcastState(code) {
  const match = matches.getMatch(code);
  for (const player of match.players) {
    if (player.socketId) {
      const state = matches.getStateForPlayer(code, player.id);
      io.to(player.socketId).emit("stateUpdate", state);
    }
  }
}

io.on("connection", (socket) => {
  // --- Create a match ---
  socket.on("createMatch", ({ playerId, playerName, maxPlayers }, callback) => {
    try {
      const code = matches.createMatch({
        hostId: playerId,
        hostName: playerName,
        maxPlayers: maxPlayers || 2,
      });
      matches.attachSocket(code, playerId, socket.id);
      socket.join(code);
      socket.data.matchCode = code;
      socket.data.playerId = playerId;
      // Send the initial state directly in the ack response - relying
      // solely on the broadcastState below is a race: it can arrive
      // before the client has finished mounting its game screen and
      // attaching a listener, in which case the message is lost forever
      // (socket.io doesn't replay past events to a newly-added listener).
      const state = matches.getStateForPlayer(code, playerId);
      callback({ ok: true, code, state });
      broadcastState(code);
    } catch (err) {
      callback({ ok: false, error: err.message });
    }
  });

  // --- Join a match by code ---
  socket.on("joinMatch", ({ code, playerId, playerName }, callback) => {
    try {
      matches.joinMatch({ code, playerId, playerName });
      matches.attachSocket(code, playerId, socket.id);
      socket.join(code);
      socket.data.matchCode = code;
      socket.data.playerId = playerId;
      const state = matches.getStateForPlayer(code, playerId);
      callback({ ok: true, state });
      broadcastState(code);
    } catch (err) {
      callback({ ok: false, error: err.message });
    }
  });

  // --- Reconnect to an in-progress match ---
  socket.on("rejoinMatch", ({ code, playerId }, callback) => {
    try {
      matches.attachSocket(code, playerId, socket.id);
      socket.join(code);
      socket.data.matchCode = code;
      socket.data.playerId = playerId;
      const state = matches.getStateForPlayer(code, playerId);
      callback({ ok: true, state });
      broadcastState(code);
    } catch (err) {
      callback({ ok: false, error: err.message });
    }
  });

  // --- Host starts the match once enough players have joined ---
  socket.on("startMatch", ({ code }, callback) => {
    try {
      matches.startMatch(code);
      callback({ ok: true });
      broadcastState(code);
    } catch (err) {
      callback({ ok: false, error: err.message });
    }
  });

  // --- Gameplay actions ---
  socket.on("drawCard", (_data, callback) => {
    handleAction(socket, callback, (engine, playerId) => {
      engine.drawCard(playerId);
    });
  });

  socket.on("playCardFromHand", ({ cardId, pileIndex }, callback) => {
    handleAction(socket, callback, (engine, playerId) => {
      engine.playCardFromHand(playerId, cardId, pileIndex);
    });
  });

  socket.on("moveRun", ({ fromPileIndex, cardId, toPileIndex }, callback) => {
    handleAction(socket, callback, (engine, playerId) => {
      engine.moveRun(playerId, fromPileIndex, cardId, toPileIndex);
    });
  });

  socket.on("passTurn", (_data, callback) => {
    handleAction(socket, callback, (engine, playerId) => {
      engine.passTurn(playerId);
    });
  });

  socket.on("disconnect", () => {
    const result = matches.markDisconnected(socket.id);
    if (result) {
      broadcastState(result.code);
      matches.removeMatchIfEmpty(result.code);
    }
  });
});

function handleAction(socket, callback, actionFn) {
  const code = socket.data.matchCode;
  const playerId = socket.data.playerId;
  try {
    const match = matches.getMatch(code);
    if (!match.engine) throw new Error("Match hasn't started yet");
    actionFn(match.engine, playerId);
    callback({ ok: true });
    broadcastState(code);
  } catch (err) {
    callback({ ok: false, error: err.message });
  }
}

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Kings Corner server listening on port ${PORT}`);
});

module.exports = { server, io };
