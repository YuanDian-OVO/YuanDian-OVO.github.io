import assert from 'node:assert/strict';
import {
  AvalonEngine,
  BAD_ROLES,
  MAX_PLAYERS,
  NIGHT_MS,
  roleDeck,
  teamSizes,
  cleanName,
  cleanChat,
} from './engine.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('ok   ' + name);
  } catch (error) {
    console.error('FAIL ' + name);
    throw error;
  }
}

function setup(n = 5) {
  const e = new AvalonEngine();
  for (let i = 0; i < n; i++) e.addPlayer('p' + i, '玩家' + (i + 1));
  return e;
}

function byRole(e, role) {
  return e.players.find((p) => e.roles.get(p.id) === role);
}

/** 让当前队长选一支合法队伍，全部赞成，并模拟任务票。 */
function runMission(e, { fail = false } = {}) {
  assert.equal(e.phase, 'team_select');
  const leader = e.leaderId;
  const team = e.players.slice(0, e.teamSize).map((p) => p.id);
  assert.deepEqual(e.selectTeam(leader, team), { ok: true });
  assert.equal(e.phase, 'vote');
  for (const p of e.players) assert.deepEqual(e.vote(p.id, true), { ok: true });
  assert.equal(e.phase, 'mission');
  const bad = team.find((id) => BAD_ROLES.has(e.roles.get(id)));
  for (const id of team) {
    const role = e.roles.get(id);
    if (fail && id === bad) assert.deepEqual(e.missionVote(id, false), { ok: true });
    else assert.deepEqual(e.missionVote(id, true), { ok: true });
  }
}

test('role decks and team sizes match the original tables', () => {
  for (let n = 5; n <= 10; n++) {
    assert.equal(roleDeck(n).length, n);
    assert.equal(teamSizes(n).length, 5);
    assert.equal(roleDeck(n).filter((r) => r === '梅林').length, 1);
    assert.equal(roleDeck(n).filter((r) => r === '刺客').length, 1);
  }
  assert.deepEqual(teamSizes(5), [2, 3, 2, 3, 3]);
  assert.deepEqual(teamSizes(10), [3, 4, 4, 5, 5]);
  assert.equal(roleDeck(10).filter((r) => r === '爪牙').length, 2);
});

test('names: trims, limits, rejects duplicates and over-capacity', () => {
  const e = new AvalonEngine();
  assert.equal(cleanName('  北  辰  '), '北 辰');
  assert.equal(cleanName('x'.repeat(40)).length, 20);
  assert.equal(cleanChat('a\u0000b'), 'a b');
  assert.equal(e.addPlayer('a', '  ').ok, false);
  assert.equal(e.addPlayer('a', '北辰').ok, true);
  assert.equal(e.addPlayer('b', '北辰').ok, false);
  assert.equal(e.addPlayer('b', '阿瓦隆').ok, true);
  assert.equal(e.hostId, 'a');
  for (let i = 2; i < MAX_PLAYERS; i++) assert.equal(e.addPlayer('p' + i, '玩家' + i).ok, true);
  assert.equal(e.players.length, 10);
  assert.equal(e.addPlayer('p10', '第十一人').ok, false);
});

test('only the host starts, and only with 5–10 players', () => {
  const small = setup(4);
  assert.equal(small.startGame('p0').ok, false);
  small.addPlayer('p4', '玩家5');
  assert.equal(small.startGame('p1').ok, false);
  assert.equal(small.startGame('p0').ok, true);
  assert.equal(small.phase, 'night');
  assert.equal(small.round, 1);
  assert.equal(small.teamSize, 2);
  assert.equal(small.startGame('p0').ok, false);
});

test('the night phase lasts five seconds then opens team selection', () => {
  const e = setup();
  e.startGame('p0', 1000);
  assert.equal(e.phase, 'night');
  assert.equal(e.tick(1000 + NIGHT_MS - 1), false);
  assert.equal(e.tick(1000 + NIGHT_MS), true);
  assert.equal(e.phase, 'team_select');
  assert.equal(e.tick(99999), false);
});

test('views keep other roles secret until the game is over', () => {
  const e = setup(7);
  e.startGame('p0', 0, () => 0.42);
  const v = e.view('p0', 0);
  assert.equal(v.me.role, e.roles.get('p0'));
  for (const p of v.players) assert.equal('role' in p, false);
  assert.deepEqual(v.allRoles, []);
  assert.equal(v.nightInfo.length > 0, true);
  const countRoles = e.players.reduce((acc, p) => {
    const r = e.roles.get(p.id);
    acc[r] = (acc[r] || 0) + 1;
    return acc;
  }, {});
  assert.equal(countRoles['爪牙'], 1);
  assert.equal(countRoles['忠臣'], 2);
});

test('night information matches each role', () => {
  const e = setup(7);
  e.roles = new Map([
    ['p0', '梅林'],
    ['p1', '派西维尔'],
    ['p2', '忠臣'],
    ['p3', '忠臣'],
    ['p4', '莫甘娜'],
    ['p5', '刺客'],
    ['p6', '爪牙'],
  ]);
  assert.match(e._nightInfo('p0').join(' '), /5.*6.*7/);
  assert.match(e._nightInfo('p1').join(' '), /1.*5/);
  assert.equal(e._nightInfo('p1')[0].includes('2'), false);
  for (const id of ['p4', 'p5', 'p6']) {
    const info = e._nightInfo(id).join(' ');
    assert.match(info, /坏人同伴/);
  }
  assert.match(e._nightInfo('p5')[1], /随时可以刺杀/);
  assert.equal(e._nightInfo('p2')[0], '你没有夜晚信息，靠推理。');
});

test('only the leader proposes exactly the right number of distinct players', () => {
  const e = setup();
  e.startGame('p0', 0, () => 0.2);
  e.tick(5000);
  const leader = e.leaderId;
  const other = e.players.find((p) => p.id !== leader);
  assert.equal(e.selectTeam(other.id, e.players.slice(0, 2).map((p) => p.id)).ok, false);
  assert.equal(e.selectTeam(leader, [leader]).ok, false);
  assert.equal(e.selectTeam(leader, [leader, leader]).ok, false);
  assert.equal(e.selectTeam(leader, ['nope', leader]).ok, false);
  assert.equal(e.selectTeam(leader, e.players.slice(0, 2).map((p) => p.id)).ok, true);
  assert.equal(e.phase, 'vote');
});

test('one vote per player; majority approves and opens the mission', () => {
  const e = setup();
  e.startGame('p0', 0);
  e.tick(5000);
  const leader = e.leaderId;
  e.selectTeam(leader, e.players.slice(0, 2).map((p) => p.id));
  assert.equal(e.vote('p0', true).ok, true);
  assert.equal(e.vote('p0', true).ok, false);
  assert.equal(e.vote('p1', false).ok, true);
  assert.equal(e.vote('p2', true).ok, true);
  assert.equal(e.vote('p3', true).ok, true);
  assert.equal(e.phase, 'vote');
  assert.equal(e.vote('p4', true).ok, true);
  assert.equal(e.phase, 'mission');
  assert.equal(e.voteDetail.approveCount, 4);
  assert.equal(e.voteDetail.rejectCount, 1);
  assert.equal(e.voteDetail.passed, true);
  assert.equal(e.rejectCount, 0);
});

test('five rejected teams in a row end the game for evil', () => {
  const e = setup();
  e.startGame('p0', 0);
  e.tick(5000);
  for (let i = 0; i < 5; i++) {
    assert.equal(e.phase, 'team_select');
    const leader = e.leaderId;
    e.selectTeam(leader, e.players.slice(0, e.teamSize).map((p) => p.id));
    for (const p of e.players) e.vote(p.id, false);
    assert.equal(e.rejectCount, i + 1);
    if (i < 4) assert.notEqual(e.leaderId, leader);
  }
  assert.equal(e.phase, 'ended');
  assert.equal(e.winner, 'bad');
  assert.match(e.log.at(-1).text, /连续 5 次/);
});

test('good players cannot sabotage; any fail vote fails a mission', () => {
  const e = setup(6);
  e.startGame('p0', 0);
  e.tick(5000);
  e.roles = new Map([
    ['p0', '梅林'],
    ['p1', '派西维尔'],
    ['p2', '忠臣'],
    ['p3', '忠臣'],
    ['p4', '莫甘娜'],
    ['p5', '刺客'],
  ]);
  assert.equal(e.selectTeam(e.leaderId, ['p0', 'p4']).ok, true);
  assert.equal(e.phase, 'vote');
  for (const p of e.players) e.vote(p.id, true);
  assert.equal(e.phase, 'mission');
  const good = e.proposedTeam.find((id) => !BAD_ROLES.has(e.roles.get(id)));
  const bad = e.proposedTeam.find((id) => BAD_ROLES.has(e.roles.get(id)));
  assert.equal(e.missionVote(good, false).ok, false);
  assert.equal(e.missionVote(bad, false).ok, true);
  for (const id of e.proposedTeam) if (id !== bad) assert.equal(e.missionVote(id, true).ok, true);
  assert.equal(e.failCount, 1);
  assert.equal(e.successCount, 0);
  assert.equal(e.history.at(-1).fails, 1);
});


test('three successful missions trigger assassination; hitting Merlin lets evil win', () => {
  const e = setup(7);
  e.startGame('p0', 0);
  e.tick(5000);
  e.roles = new Map([
    ['p0', '梅林'],
    ['p1', '派西维尔'],
    ['p2', '忠臣'],
    ['p3', '忠臣'],
    ['p4', '莫甘娜'],
    ['p5', '刺客'],
    ['p6', '爪牙'],
  ]);
  for (let i = 0; i < 3; i++) {
    if (e.phase === 'assassinate') break;
    runMission(e);
  }
  assert.equal(e.successCount, 3);
  assert.equal(e.phase, 'assassinate');
  // 刺客能提前动手，不必等到三次任务成功。
  assert.equal(e.assassinate('p5', 'p0').ok, true);
  assert.equal(e.winner, 'bad');
  assert.equal(e.phase, 'ended');
  const ended = e.view('p0');
  assert.equal(ended.allRoles.length, 7);
  assert.equal(ended.votes.length, 0);
});

test('assassin missing Merlin gives the win to good, and can decline', () => {
  for (const target of ['p2', null]) {
    const e = setup(7);
    e.startGame('p0', 0);
    e.tick(5000);
    e.roles = new Map([
      ['p0', '梅林'],
      ['p1', '派西维尔'],
      ['p2', '忠臣'],
      ['p3', '忠臣'],
      ['p4', '莫甘娜'],
      ['p5', '刺客'],
      ['p6', '爪牙'],
    ]);
    for (let i = 0; i < 3; i++) runMission(e);
    assert.equal(e.phase, 'assassinate');
    assert.equal(e.assassinate('p4', 'p0').ok, false);
    if (target) {
      assert.equal(e.assassinate('p5', target).ok, true);
      assert.equal(e.winner, 'good');
    } else {
      assert.equal(e.passAssassinate('p4').ok, false);
      assert.equal(e.passAssassinate('p5').ok, true);
      assert.equal(e.winner, 'good');
    }
    assert.equal(e.phase, 'ended');
  }
});

test('disconnect during a round voids it and returns everyone to the lobby', () => {
  const e = setup(5);
  e.startGame('p0', 0);
  e.tick(5000);
  assert.equal(e.removePlayer('p3'), true);
  assert.equal(e.phase, 'waiting');
  assert.equal(e.round, 0);
  assert.equal(e.roles.size, 0);
  assert.equal(e.players.length, 4);
  assert.equal(e.view('p0').me.role, null);
});

test('host transfer, chat limits and reset', () => {
  const e = setup(5);
  assert.equal(e.removePlayer('p0'), true);
  assert.equal(e.hostId, 'p1');
  assert.equal(e.reset('p0').ok, false);
  assert.equal(e.addChat('p1', '  hi\u0000there  ').ok, true);
  assert.equal(e.chat.at(-1).text, 'hi there');
  assert.equal(e.addChat('nope', 'hey').ok, false);
  assert.equal(e.addChat('p1', '   ').ok, false);
  e.startGame('p1', 0);
  assert.equal(e.reset('p1').ok, true);
  assert.equal(e.phase, 'waiting');
  assert.equal(e.players.length, 4);
});

test('starting again after the end re-deals roles and clears history', () => {
  const e = setup(5);
  e.startGame('p0', 0);
  e.tick(5000);
  for (let i = 0; i < 3; i++) {
    if (e.phase === 'assassinate') break;
    runMission(e);
  }
  assert.equal(e.phase, 'assassinate');
  e.passAssassinate(byRole(e, '刺客').id);
  assert.equal(e.phase, 'ended');
  assert.equal(e.startGame('p0', 10).ok, true);
  assert.equal(e.phase, 'night');
  assert.equal(e.successCount, 0);
  assert.equal(e.history.length, 0);
  assert.equal(e.roles.size, 5);
});

console.log(`\n${passed} Avalon engine tests passed.`);
