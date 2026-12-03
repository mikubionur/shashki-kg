const { test } = require('node:test');
const assert = require('node:assert/strict');
const { initial, moves, play } = require('../public/rules');
function position(pieces) {
  const board = Array(64).fill(0);
  for (const [cell, piece] of pieces) board[cell] = piece;
  return { board, turn: 1, forced: null, winner: null };
}
test('opening has twelve stones per side and seven white moves', () => {
  const board = initial();
  assert.equal(board.filter(value => value === 1).length, 12);
  assert.equal(board.filter(value => value === -1).length, 12);
  assert.equal(moves(board, 1).length, 7);
});
test('backward capture is compulsory and defeats last opponent', () => {
  const game = position([[26, 1], [35, -1], [40, 1]]);
  assert.deepEqual(moves(game.board, 1), [{ from: 26, to: 44, enemy: 35 }]);
  assert.equal(play(game, 40, 33), null);
  assert.equal(play(game, 26, 44).winner, 1);
});
test('promotion mid-capture unlocks flying king landings', () => {
  const game = position([[17, 1], [10, -1], [21, -1]]);
  const next = play(game, 17, 3);
  assert.equal(next.forced, 3);
  assert.equal(next.board[3], 2);
  assert.deepEqual(moves(next.board, 1, next.forced, next.captured).map(m => m.to), [30, 39]);
  assert.equal(play(next, 3, 39).winner, 1);
});
test('a captured stone obstructs flying king until the turn ends', () => {
  const game = position([[35, 2], [26, -1], [44, -1]]);
  const next = play(game, 35, 17);
  assert.equal(next.forced, null);
  assert.equal(next.turn, -1);
  assert.equal(next.board[44], -1);
});
test('three occurrences of board and turn finish the game as a draw', () => {
  let game = position([[56, 2], [62, -2]]);
  game.positions = { [game.board.join(',') + ':1']: 1 };
  for (let round = 0; round < 2; round++) {
    for (const [from, to] of [[56, 49], [62, 55], [49, 56], [55, 62]]) {
      game = play(game, from, to);
      assert.ok(game);
    }
  }
  assert.equal(game.winner, 0);
});
