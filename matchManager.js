const { GameEngine } = require("./gameEngine");

/**
 * MATCH MANAGER
 * -------------
 * Sits between raw socket connections and the GameEngine. Responsibilities:
 *  - Generate short, shareable match codes (e.g. "BQXK")
 *  - Track which socket belongs to which player, in which match
 *  - Build a PER-PLAYER view of state (never leak opponents' hands)
 *  - Clean up matches when everyone disconnects
 *
 * This is in-memory only (a Map). That's fine for getting online play
 * working end-to-end. Swapping this for Redis/a database later (so a
 * server restart doesn't wipe live matches) is a separate, later step.
 */

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I confusion

function generateMatchCode(length = 4) {
  let code = "";
  for (let i = 0; i < length; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

class MatchManager {
  constructor() {
    this.matches = new Map(); // matchCode -> { engine, players: [{id, socketId, name}], maxPlayers, started }
  }

  createMatch({ hostId, hostName, maxPlayers }) {
    let code;
    do {
      code = generateMatchCode();
    } while (this.matches.has(code));

    this.matches.set(code, {
      engine: null, // created once the match starts (need final player list)
      players: [{ id: hostId, name: hostName, socketId: null, connected: true }],
      maxPlayers,
      started: false,
    });

    return code;
  }

  joinMatch({ code, playerId, playerName }) {
    const match = this.matches.get(code);
    if (!match) throw new Error("Match not found");
    if (match.started) throw new Error("Match already started");
    if (match.players.length >= match.maxPlayers) {
      throw new Error("Match is full");
    }
    match.players.push({
      id: playerId,
      name: playerName,
      socketId: null,
      connected: true,
    });
    return match;
  }

  attachSocket(code, playerId, socketId) {
    const match = this.matches.get(code);
    if (!match) return;
    const player = match.players.find((p) => p.id === playerId);
    if (player) {
      player.socketId = socketId;
      player.connected = true;
    }
  }

  markDisconnected(socketId) {
    for (const [code, match] of this.matches.entries()) {
      const player = match.players.find((p) => p.socketId === socketId);
      if (player) {
        player.connected = false;
        return { code, playerId: player.id };
      }
    }
    return null;
  }

  startMatch(code) {
    const match = this.matches.get(code);
    if (!match) throw new Error("Match not found");
    if (match.players.length < 2) {
      throw new Error("Need at least 2 players to start");
    }
    match.engine = new GameEngine(match.players.map((p) => p.id));
    match.started = true;
    return match;
  }

  getMatch(code) {
    const match = this.matches.get(code);
    if (!match) throw new Error("Match not found");
    return match;
  }

  removeMatchIfEmpty(code) {
    const match = this.matches.get(code);
    if (!match) return;
    const anyoneConnected = match.players.some((p) => p.connected);
    if (!anyoneConnected) {
      this.matches.delete(code);
    }
  }

  /**
   * Build the state a SPECIFIC player is allowed to see:
   * - their own full hand
   * - everyone else's hand as just a count (never the actual cards)
   * - all piles (public info)
   * - stockpile count (never the actual cards, order matters for fairness)
   */
  getStateForPlayer(code, playerId) {
    const match = this.getMatch(code);
    if (!match.engine) {
      return {
        code,
        started: false,
        maxPlayers: match.maxPlayers,
        players: match.players.map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
      };
    }

    const engine = match.engine;
    const hands = {};
    for (const id of engine.playerIds) {
      hands[id] = id === playerId ? engine.hands[id] : { count: engine.hands[id].length };
    }

    return {
      code,
      started: true,
      currentPlayer: engine.currentPlayer(),
      hasDrawnThisTurn: engine.hasDrawnThisTurn,
      piles: engine.piles,
      stockpileCount: engine.stockpile.length,
      hands,
      winner: engine.winner,
      players: match.players.map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
    };
  }
}

module.exports = { MatchManager, generateMatchCode };
