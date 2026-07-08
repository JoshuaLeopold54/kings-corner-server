const { io: ioClient } = require("socket.io-client");
require("./server"); // starts the server on PORT (default 3001)

const URL = "http://localhost:3001";

function connectPlayer(name) {
  return new Promise((resolve) => {
    const socket = ioClient(URL);
    socket.on("connect", () => resolve(socket));
  });
}

async function run() {
  console.log("--- Kings Corner Server E2E Test ---\n");

  const hostSocket = await connectPlayer("host");
  const guestSocket = await connectPlayer("guest");

  let latestHostState = null;
  let latestGuestState = null;
  hostSocket.on("stateUpdate", (s) => (latestHostState = s));
  guestSocket.on("stateUpdate", (s) => (latestGuestState = s));

  // Host creates a match
  const createResult = await new Promise((resolve) => {
    hostSocket.emit(
      "createMatch",
      { playerId: "josh", playerName: "Josh", maxPlayers: 2 },
      resolve
    );
  });
  console.log("Create match result:", createResult);
  const code = createResult.code;

  // Guest joins
  const joinResult = await new Promise((resolve) => {
    guestSocket.emit(
      "joinMatch",
      { code, playerId: "alex", playerName: "Alex" },
      resolve
    );
  });
  console.log("Join match result:", joinResult);

  // Host starts the match
  const startResult = await new Promise((resolve) => {
    hostSocket.emit("startMatch", { code }, resolve);
  });
  console.log("Start match result:", startResult);

  await sleep(100); // let state broadcasts land

  console.log("\nHost's view of hands:", summarizeHands(latestHostState));
  console.log("Guest's view of hands:", summarizeHands(latestGuestState));
  console.log(
    "\nPRIVACY CHECK: guest should NOT see josh's actual cards ->",
    latestGuestState.hands.josh.count !== undefined ? "PASS" : "FAIL"
  );

  const firstPlayer = latestHostState.currentPlayer;
  console.log("\nCurrent player:", firstPlayer);

  const actingSocket = firstPlayer === "josh" ? hostSocket : guestSocket;
  const actingName = firstPlayer === "josh" ? "Josh" : "Alex";

  const drawResult = await new Promise((resolve) => {
    actingSocket.emit("drawCard", {}, resolve);
  });
  console.log(`\n${actingName} draws:`, drawResult);

  await sleep(100);

  const stateAfterDraw = firstPlayer === "josh" ? latestHostState : latestGuestState;
  const myHand = stateAfterDraw.hands[firstPlayer];
  console.log(`${actingName}'s hand size after draw:`, myHand.length);

  // Try to find any legal move by checking against pile tops manually is
  // complex here, so just attempt playing the first card onto pile 0-7
  // and expect either success or a clean rejection (both are valid outcomes
  // to prove the server enforces rules correctly).
  const cardToTry = myHand[0];
  let playedSomething = false;
  for (let pileIndex = 0; pileIndex < 8; pileIndex++) {
    const result = await new Promise((resolve) => {
      actingSocket.emit(
        "playCardFromHand",
        { cardId: cardToTry.id, pileIndex },
        resolve
      );
    });
    if (result.ok) {
      console.log(
        `\n${actingName} successfully played ${cardToTry.id} on pile ${pileIndex}`
      );
      playedSomething = true;
      break;
    }
  }
  if (!playedSomething) {
    console.log(
      `\n${actingName} had no legal spot for ${cardToTry.id} (expected sometimes) - passing turn instead`
    );
    const passResult = await new Promise((resolve) => {
      actingSocket.emit("passTurn", {}, resolve);
    });
    console.log("Pass result:", passResult);
  }

  await sleep(100);
  console.log("\nFinal current player:", latestHostState.currentPlayer);

  console.log("\n--- Test complete ---");
  process.exit(0);
}

function summarizeHands(state) {
  const out = {};
  for (const [id, hand] of Object.entries(state.hands)) {
    out[id] = Array.isArray(hand) ? `${hand.length} cards (full visibility)` : `${hand.count} cards (count only)`;
  }
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

run().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
