const { GameEngine } = require("./gameEngine");

console.log("--- Kings Corner Engine Smoke Test ---\n");

const game = new GameEngine(["josh", "alex"]);

console.log("Players:", game.playerIds);
console.log("Josh's hand (7 cards expected):", game.hands.josh.length);
console.log("Alex's hand (7 cards expected):", game.hands.alex.length);
console.log("Stockpile remaining:", game.stockpile.length);
console.log(
  "Total piles:",
  game.piles.length,
  "-> center:",
  game.piles.filter((p) => p.type === "center").length,
  ", corner:",
  game.piles.filter((p) => p.type === "corner").length
);

console.log("\nCurrent player:", game.currentPlayer());

// Simulate a draw + check legal moves
game.drawCard("josh");
console.log("\nAfter Josh draws, hand size:", game.hands.josh.length);

const legalMoves = game.getLegalMovesForPlayer("josh");
console.log("Josh's legal moves available:", legalMoves.length);
if (legalMoves.length > 0) {
  console.log("Example legal move:", legalMoves[0]);
}

game.passTurn("josh");
console.log("\nAfter pass, current player:", game.currentPlayer());

console.log("\n--- Test complete: engine runs without errors ---");
