/**
 * KINGS CORNER GAME ENGINE
 * ------------------------
 * Pure game logic. No UI, no networking. This is the "referee" that will
 * eventually run on the server so no client can cheat.
 *
 * ASSUMPTIONS (confirm/adjust these before building further):
 * 1. Deal size scales with player count: 2p=7 cards, 3p=6 cards, 4p=5 cards.
 * 2. Layout = 8 piles total: 4 "center" piles (started from stockpile
 *    turn-ups, any card can restart them once emptied) + 4 "corner" piles
 *    (only a King can ever start these, forever).
 * 3. Playing is OPTIONAL each turn, even if legal moves exist.
 * 4. Turn order: draw 1 card, then make 0+ voluntary plays, then pass.
 * 5. When the stockpile runs out, the game continues without drawing
 *    (players just play what they have). Game ends when someone empties
 *    their hand, OR no player can make any move and stockpile is empty
 *    (declared a stalemate -> lowest card count wins).
 */

const SUITS = ["hearts", "diamonds", "clubs", "spades"];
const RED_SUITS = new Set(["hearts", "diamonds"]);

// Rank order, King high, Ace low (matches "K-Q-J-10-...-2-A")
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
// RANKS[0] = 'A' (value 1) ... RANKS[12] = 'K' (value 13)

function rankValue(rank) {
  return RANKS.indexOf(rank) + 1; // A=1 ... K=13
}

function cardColor(suit) {
  return RED_SUITS.has(suit) ? "red" : "black";
}

function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({
        id: `${rank}-${suit}`,
        rank,
        suit,
        color: cardColor(suit),
      });
    }
  }
  return deck;
}

function shuffle(deck) {
  const arr = [...deck];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function dealSizeForPlayerCount(numPlayers) {
  const table = { 2: 7, 3: 6, 4: 5 };
  return table[numPlayers];
}

// A pile is: { type: 'center' | 'corner', cards: [card, ...] }
// cards[cards.length - 1] is the top of the pile (what you play onto).

function canPlaceOnPile(card, pile) {
  if (pile.cards.length === 0) {
    // Empty pile.
    if (pile.type === "corner") {
      return card.rank === "K";
    }
    // Empty center pile: any card can restart it.
    return true;
  }
  const top = pile.cards[pile.cards.length - 1];
  return (
    rankValue(card.rank) === rankValue(top.rank) - 1 &&
    cardColor(card.suit) !== cardColor(top.suit)
  );
}

// A "run" is a card plus everything correctly stacked on top of it within
// a single pile (i.e., a valid descending/alternating sequence). Moving a
// run means moving that card and all cards above it together.
function getRunStartingAt(pile, cardIndexInPile) {
  return pile.cards.slice(cardIndexInPile);
}

function isValidSequence(cards) {
  for (let i = 1; i < cards.length; i++) {
    const prev = cards[i - 1];
    const curr = cards[i];
    if (
      rankValue(curr.rank) !== rankValue(prev.rank) - 1 ||
      cardColor(curr.suit) === cardColor(prev.suit)
    ) {
      return false;
    }
  }
  return true;
}

class GameEngine {
  constructor(playerIds) {
    if (playerIds.length < 2 || playerIds.length > 4) {
      throw new Error("Kings Corner supports 2-4 players");
    }
    this.playerIds = playerIds;
    this.hands = {}; // playerId -> [card, ...]
    this.piles = []; // 8 piles: index 0-3 = center, 4-7 = corner
    this.stockpile = [];
    this.currentPlayerIndex = 0;
    this.hasDrawnThisTurn = false;
    this.winner = null;
    this._setup();
  }

  _setup() {
    const deck = shuffle(createDeck());
    const dealSize = dealSizeForPlayerCount(this.playerIds.length);

    for (const id of this.playerIds) {
      this.hands[id] = deck.splice(0, dealSize);
    }

    // 4 center piles, each turned up with one card from the deck.
    for (let i = 0; i < 4; i++) {
      this.piles.push({ type: "center", cards: [deck.shift()] });
    }
    // 4 empty corner piles (King-only, forever).
    for (let i = 0; i < 4; i++) {
      this.piles.push({ type: "corner", cards: [] });
    }

    this.stockpile = deck; // whatever remains
  }

  currentPlayer() {
    return this.playerIds[this.currentPlayerIndex];
  }

  // --- Actions ---

  drawCard(playerId) {
    this._assertTurn(playerId);
    if (this.hasDrawnThisTurn) {
      throw new Error("Already drew this turn");
    }
    if (this.stockpile.length > 0) {
      const card = this.stockpile.shift();
      this.hands[playerId].push(card);
    }
    // If stockpile is empty, drawing is a no-op (per assumption #5).
    this.hasDrawnThisTurn = true;
  }

  /**
   * Play a single card from hand onto a pile.
   * cardId: id of the card in the player's hand
   * pileIndex: 0-7
   */
  playCardFromHand(playerId, cardId, pileIndex) {
    this._assertTurn(playerId);
    const hand = this.hands[playerId];
    const cardIdx = hand.findIndex((c) => c.id === cardId);
    if (cardIdx === -1) throw new Error("Card not in hand");

    const card = hand[cardIdx];
    const pile = this.piles[pileIndex];
    if (!canPlaceOnPile(card, pile)) {
      throw new Error("Illegal move: card does not fit on that pile");
    }

    hand.splice(cardIdx, 1);
    pile.cards.push(card);
    this._checkWin(playerId);
  }

  /**
   * Move a run (a card and everything stacked on it) from one pile to
   * another. fromPileIndex/toPileIndex are 0-7. cardId identifies the
   * bottom card of the run being moved.
   */
  moveRun(playerId, fromPileIndex, cardId, toPileIndex) {
    this._assertTurn(playerId);
    const fromPile = this.piles[fromPileIndex];
    const toPile = this.piles[toPileIndex];

    const startIdx = fromPile.cards.findIndex((c) => c.id === cardId);
    if (startIdx === -1) throw new Error("Card not found in source pile");

    const run = getRunStartingAt(fromPile, startIdx);
    if (!isValidSequence(run)) {
      throw new Error("Cards above this one don't form a valid run");
    }

    const leadCard = run[0];
    if (!canPlaceOnPile(leadCard, toPile)) {
      throw new Error("Illegal move: run does not fit on target pile");
    }

    fromPile.cards.splice(startIdx);
    toPile.cards.push(...run);
  }

  /** Voluntarily end turn (playing is optional per your rules). */
  passTurn(playerId) {
    this._assertTurn(playerId);
    if (!this.hasDrawnThisTurn) {
      throw new Error("Must draw before passing");
    }
    this._advanceTurn();
  }

  // --- Queries (useful for the UI to highlight legal moves) ---

  getLegalMovesForPlayer(playerId) {
    const hand = this.hands[playerId];
    const moves = [];
    hand.forEach((card) => {
      this.piles.forEach((pile, pileIndex) => {
        if (canPlaceOnPile(card, pile)) {
          moves.push({ type: "playFromHand", cardId: card.id, pileIndex });
        }
      });
    });
    return moves;
  }

  // --- Internal helpers ---

  _assertTurn(playerId) {
    if (this.winner) throw new Error("Game is already over");
    if (this.currentPlayer() !== playerId) {
      throw new Error("Not this player's turn");
    }
  }

  _advanceTurn() {
    this.currentPlayerIndex =
      (this.currentPlayerIndex + 1) % this.playerIds.length;
    this.hasDrawnThisTurn = false;
    this._checkStalemate();
  }

  _checkWin(playerId) {
    if (this.hands[playerId].length === 0) {
      this.winner = playerId;
    }
  }

  _checkStalemate() {
    if (this.stockpile.length > 0) return;
    const noOneCanMove = this.playerIds.every(
      (id) => this.getLegalMovesForPlayer(id).length === 0
    );
    if (noOneCanMove) {
      // Lowest card count wins per assumption #5.
      let best = null;
      for (const id of this.playerIds) {
        if (!best || this.hands[id].length < this.hands[best].length) {
          best = id;
        }
      }
      this.winner = best;
    }
  }
}

module.exports = {
  GameEngine,
  createDeck,
  shuffle,
  canPlaceOnPile,
  isValidSequence,
  rankValue,
  cardColor,
};
