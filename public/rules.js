const directions = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

function initial() {
  return Array.from({ length: 64 }, (_, i) => {
    const row = i >> 3;
    return (row + i % 8) % 2 ? (row < 3 ? -1 : row > 4 ? 1 : 0) : 0;
  });
}

function moves(board, side, forced = null, captured = []) {
  const captures = [];
  const steps = [];
  for (let from = 0; from < 64; from++) {
    if (Math.sign(board[from]) !== side || (forced !== null && from !== forced)) continue;
    const king = Math.abs(board[from]) === 2;
    for (const [dr, dc] of directions) {
      let enemy = null;
      for (let distance = 1; distance <= (king ? 7 : 2); distance++) {
        const row = (from >> 3) + dr * distance;
        const col = from % 8 + dc * distance;
        if (row < 0 || row > 7 || col < 0 || col > 7) break;
        const to = row * 8 + col;
        if (captured.includes(to)) break;
        if (board[to]) {
          if (Math.sign(board[to]) === side || enemy !== null) break;
          enemy = to;
        } else if (enemy !== null) {
          captures.push({ from, to, enemy });
          if (!king) break;
        } else {
          if (king || dr === -side) steps.push({ from, to, enemy: null });
          if (!king) break;
        }
      }
    }
  }
  return captures.length ? captures : forced !== null ? [] : steps;
}

function play(game, from, to) {
  if (game.winner !== null) return null;
  const taken = game.captured || [];
  const step = moves(game.board, game.turn, game.forced, taken).find(m => m.from === from && m.to === to);
  if (!step) return null;
  const board = game.board.slice();
  const piece = board[from];
  const promotion = Math.abs(piece) === 1 && (game.turn === 1 ? to < 8 : to >= 56);
  board[from] = 0;
  board[to] = promotion ? game.turn * 2 : piece;
  const capture = step.enemy !== null;
  const captured = capture ? [...taken, step.enemy] : taken;
  if (capture) board[step.enemy] = 0;
  const quiet = capture || Math.abs(piece) === 1 ? 0 : (game.quiet || 0) + 1;
  if (capture && moves(board, game.turn, to, captured).length) {
    return { board, turn: game.turn, forced: to, winner: null, quiet, captured };
  }
  const turn = -game.turn;
  const position = board.join(',') + ':' + turn;
  const positions = { ...(capture || Math.abs(piece) === 1 ? {} : game.positions) };
  positions[position] = (positions[position] || 0) + 1;
  const winner = !moves(board, turn).length ? game.turn : positions[position] >= 3 ? 0 : null;
  return { board, turn, forced: null, winner, quiet, captured: [], positions };
}

if (typeof module !== 'undefined') module.exports = { initial, moves, play };
