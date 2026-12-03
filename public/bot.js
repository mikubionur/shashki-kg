importScripts('rules.js');

function search(game, depth, alpha, beta) {
  if (game.winner !== null) return -game.winner * (10000 + depth);
  if (depth <= 0 && game.forced === null) {
    return game.board.reduce((score, piece) => score - Math.sign(piece) * (Math.abs(piece) === 2 ? 300 : 100), 0);
  }
  const maximize = game.turn === -1;
  let best = maximize ? -Infinity : Infinity;
  for (const move of moves(game.board, game.turn, game.forced, game.captured)) {
    const next = play(game, move.from, move.to);
    const score = search(next, depth - Number(next.turn !== game.turn), alpha, beta);
    best = maximize ? Math.max(best, score) : Math.min(best, score);
    if (maximize) alpha = Math.max(alpha, best);
    else beta = Math.min(beta, best);
    if (alpha >= beta) break;
  }
  return best;
}
self.onmessage = ({ data: { game, depth } }) => {
  let best = -Infinity;
  let selected = null;
  for (const move of moves(game.board, -1, game.forced, game.captured)) {
    const next = play(game, move.from, move.to);
    const value = search(next, depth - 1, best, Infinity);
    if (value > best) {
      best = value;
      selected = move;
    }
  }
  postMessage(selected);
};
