/**
 * 阿瓦隆 · 桌面推理局（纯规则）
 *
 * 从原版 Python 服务端移植。这里不碰网络，也不碰 DOM：
 * 房主浏览器调用这些方法，再把 view(playerId) 发给对应玩家。
 * 所有角色、身份信息都留在这个对象里，view 里只给玩家自己该看到的内容。
 */

export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 10;
export const NIGHT_MS = 5000;

export const ROLE_CAMP = {
  梅林: 'good',
  派西维尔: 'good',
  忠臣: 'good',
  莫甘娜: 'bad',
  刺客: 'bad',
  爪牙: 'bad',
};

export const BAD_ROLES = new Set(['莫甘娜', '刺客', '爪牙']);

const ROLE_DECKS = {
  5: ['梅林', '派西维尔', '忠臣', '莫甘娜', '刺客'],
  6: ['梅林', '派西维尔', '忠臣', '忠臣', '莫甘娜', '刺客'],
  7: ['梅林', '派西维尔', '忠臣', '忠臣', '莫甘娜', '刺客', '爪牙'],
  8: ['梅林', '派西维尔', '忠臣', '忠臣', '忠臣', '莫甘娜', '刺客', '爪牙'],
  9: ['梅林', '派西维尔', '忠臣', '忠臣', '忠臣', '忠臣', '莫甘娜', '刺客', '爪牙'],
  10: ['梅林', '派西维尔', '忠臣', '忠臣', '忠臣', '忠臣', '莫甘娜', '刺客', '爪牙', '爪牙'],
};

const TEAM_SIZES = {
  5: [2, 3, 2, 3, 3],
  6: [2, 3, 4, 3, 4],
  7: [2, 3, 3, 4, 4],
  8: [3, 4, 4, 5, 5],
  9: [3, 4, 4, 5, 5],
  10: [3, 4, 4, 5, 5],
};

export function roleDeck(count) {
  return [...(ROLE_DECKS[count] || [])];
}

export function teamSizes(count) {
  return [...(TEAM_SIZES[count] || [])];
}

export function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
}

export function cleanChat(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function shuffle(list, rng = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export class AvalonEngine {
  constructor() {
    this.players = [];
    this.hostId = null;
    this.phase = 'waiting';
    this.round = 0;
    this.leaderId = null;
    this.teamSize = 0;
    this.proposedTeam = [];
    this.votes = {};
    this.missionVotes = {};
    this.voteDetail = null;
    this.successCount = 0;
    this.failCount = 0;
    this.rejectCount = 0;
    this.winner = null;
    this.history = [];
    this.log = [];
    this.chat = [];
    this.roles = new Map();
    this.nightDeadline = 0;
  }

  _log(text) {
    this.log.push({ text, at: Date.now() });
    if (this.log.length > 60) this.log.splice(0, this.log.length - 60);
  }

  _player(id) {
    return this.players.find((p) => p.id === id) || null;
  }

  _number(id) {
    return this._player(id)?.number ?? '?';
  }

  _publicPlayer(id) {
    const p = this._player(id);
    return p ? { id: p.id, name: p.name, number: p.number } : null;
  }

  addPlayer(id, rawName) {
    if (this.phase !== 'waiting') return { ok: false, error: '本局已经开始了，等下一局再加入。' };
    if (this._player(id)) return { ok: true, player: this._publicPlayer(id) };
    if (this.players.length >= MAX_PLAYERS) return { ok: false, error: `房间满了，最多 ${MAX_PLAYERS} 人。` };
    const name = cleanName(rawName);
    if (!name) return { ok: false, error: '先给自己起一个名字。' };
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: '已经有同名玩家了，换个名字再加。' };
    }
    const used = new Set(this.players.map((p) => p.number));
    let number = 1;
    while (used.has(number)) number += 1;
    const player = { id, name, number };
    this.players.push(player);
    if (!this.hostId) this.hostId = id;
    this._log(`【${number}号 ${name}】加入了圆桌。`);
    return { ok: true, player: this._publicPlayer(id) };
  }

  removePlayer(id, reason = '离开') {
    const player = this._player(id);
    if (!player) return false;
    this.players = this.players.filter((p) => p.id !== id);
    const wasActive = this.phase !== 'waiting';
    if (this.hostId === id) this.hostId = this.players[0]?.id ?? null;
    if (wasActive) {
      this._clearTable();
      this.phase = 'waiting';
      this.winner = null;
      this._log(`【${player.number}号 ${player.name}】${reason}了，本局作废，回到大厅。`);
    } else {
      this._log(`【${player.number}号 ${player.name}】${reason}了。`);
    }
    return true;
  }

  _clearTable() {
    this.round = 0;
    this.leaderId = null;
    this.teamSize = 0;
    this.proposedTeam = [];
    this.votes = {};
    this.missionVotes = {};
    this.voteDetail = null;
    this.successCount = 0;
    this.failCount = 0;
    this.rejectCount = 0;
    this.winner = null;
    this.history = [];
    this.roles.clear();
    this.nightDeadline = 0;
  }

  startGame(requesterId, now = Date.now(), rng = Math.random) {
    if (requesterId !== this.hostId) return { ok: false, error: '只有房主可以开始游戏。' };
    if (this.phase === 'ended') {
      this._clearTable();
      this.phase = 'waiting';
    }
    if (this.phase !== 'waiting') return { ok: false, error: '游戏已经在进行中。' };
    const n = this.players.length;
    if (n < MIN_PLAYERS) return { ok: false, error: `至少需要 ${MIN_PLAYERS} 人才能开始，现在有 ${n} 人。` };
    if (n > MAX_PLAYERS) return { ok: false, error: `最多 ${MAX_PLAYERS} 人。` };
    const deck = shuffle(roleDeck(n), rng);
    this.roles = new Map(this.players.map((p, i) => [p.id, deck[i]]));
    this.phase = 'night';
    this.round = 1;
    this.teamSize = teamSizes(n)[0];
    this.proposedTeam = [];
    this.votes = {};
    this.missionVotes = {};
    this.voteDetail = null;
    this.successCount = 0;
    this.failCount = 0;
    this.rejectCount = 0;
    this.winner = null;
    this.history = [];
    this.nightDeadline = now + NIGHT_MS;
    const leaderIndex = Math.floor(rng() * n);
    this.leaderId = this.players[leaderIndex].id;
    this._log(`游戏开始（${n} 人局）。首轮队长是【${this._number(this.leaderId)}号】。`);
    this._log('天黑请闭眼，坏人互相确认身份。5 秒后自动进入组队。');
    return { ok: true };
  }

  tick(now = Date.now()) {
    if (this.phase !== 'night') return false;
    if (now < this.nightDeadline) return false;
    this.phase = 'team_select';
    this.nightDeadline = 0;
    this._log(`天亮了。第 ${this.round} 轮组队，队长是【${this._number(this.leaderId)}号】。`);
    return true;
  }

  _advanceLeader() {
    if (!this.players.length) {
      this.leaderId = null;
      return;
    }
    const index = this.players.findIndex((p) => p.id === this.leaderId);
    this.leaderId = this.players[(index + 1) % this.players.length].id;
  }

  _resetRoundVote() {
    this.proposedTeam = [];
    this.votes = {};
    this.missionVotes = {};
    this.voteDetail = null;
  }

  selectTeam(requesterId, ids) {
    if (this.phase !== 'team_select') return { ok: false, error: '现在不是组队阶段。' };
    if (requesterId !== this.leaderId) return { ok: false, error: '当前不是队长，不能组队。' };
    if (!Array.isArray(ids)) return { ok: false, error: '队伍列表格式不对。' };
    const unique = [...new Set(ids)];
    if (unique.length !== this.teamSize) return { ok: false, error: `这次需要选 ${this.teamSize} 人。` };
    if (!unique.every((id) => this._player(id))) return { ok: false, error: '队伍里有不存在的玩家。' };
    this.proposedTeam = unique;
    this.votes = {};
    this.missionVotes = {};
    this.voteDetail = null;
    this.phase = 'vote';
    const nums = unique.map((id) => this._number(id)).join('、');
    this._log(`队长【${this._number(requesterId)}号】提议 ${nums} 号出任务，请大家投票。`);
    return { ok: true };
  }

  vote(requesterId, approve) {
    if (this.phase !== 'vote') return { ok: false, error: '现在不是投票阶段。' };
    if (!this._player(requesterId)) return { ok: false, error: '你不在这一局里。' };
    if (Object.prototype.hasOwnProperty.call(this.votes, requesterId)) return { ok: false, error: '你已经投过票了。' };
    this.votes[requesterId] = Boolean(approve);
    if (Object.keys(this.votes).length < this.players.length) return { ok: true };

    const approveIds = this.players.filter((p) => this.votes[p.id]).map((p) => p.id);
    const rejectIds = this.players.filter((p) => !this.votes[p.id]).map((p) => p.id);
    const approved = approveIds.length > rejectIds.length;
    this.voteDetail = {
      leaderNum: this._number(this.leaderId),
      teamNums: this.proposedTeam.map((id) => this._number(id)),
      approveNums: approveIds.map((id) => this._number(id)),
      rejectNums: rejectIds.map((id) => this._number(id)),
      approveCount: approveIds.length,
      rejectCount: rejectIds.length,
      passed: approved,
    };
    this.history.push({
      kind: 'vote',
      round: this.round,
      leaderNum: this.voteDetail.leaderNum,
      teamNums: [...this.voteDetail.teamNums],
      approveNums: [...this.voteDetail.approveNums],
      rejectNums: [...this.voteDetail.rejectNums],
      approveCount: approveIds.length,
      rejectCount: rejectIds.length,
      passed: approved,
    });
    if (approved) {
      this.rejectCount = 0;
      this.phase = 'mission';
      this.missionVotes = {};
      this._log(
        `投票通过（赞成 ${approveIds.length} / 反对 ${rejectIds.length}）。${this.voteDetail.teamNums.join('、')} 号执行第 ${this.round} 次任务。`,
      );
    } else {
      this.rejectCount += 1;
      this._log(`投票否决（赞成 ${approveIds.length} / 反对 ${rejectIds.length}）。连续否决 ${this.rejectCount}/5。`);
      if (this.rejectCount >= 5) {
        this.phase = 'ended';
        this.winner = 'bad';
        this._log('连续 5 次组队被否决，坏人胜利！');
      } else {
        this._advanceLeader();
        this.phase = 'team_select';
        this._resetRoundVote();
        this._log(`队长换人，现在由【${this._number(this.leaderId)}号】组队。`);
      }
    }
    return { ok: true };
  }

  missionVote(requesterId, success) {
    if (this.phase !== 'mission') return { ok: false, error: '现在不是任务阶段。' };
    if (!this.proposedTeam.includes(requesterId)) return { ok: false, error: '你不在这次的任务队伍里。' };
    if (Object.prototype.hasOwnProperty.call(this.missionVotes, requesterId)) return { ok: false, error: '你已经投过任务票了。' };
    if (!success && !BAD_ROLES.has(this.roles.get(requesterId))) return { ok: false, error: '好人只能让任务成功。' };
    this.missionVotes[requesterId] = Boolean(success);
    if (Object.keys(this.missionVotes).length < this.proposedTeam.length) return { ok: true };

    const fails = this.proposedTeam.filter((id) => !this.missionVotes[id]).length;
    const teamNums = this.proposedTeam.map((id) => this._number(id));
    if (fails > 0) {
      this.failCount += 1;
      this._log(`第 ${this.round} 次任务失败：${fails} 票反对。累计成功 ${this.successCount} / 失败 ${this.failCount}。`);
    } else {
      this.successCount += 1;
      this._log(`第 ${this.round} 次任务成功。累计成功 ${this.successCount} / 失败 ${this.failCount}。`);
    }
    this.history.push({
      kind: 'mission',
      round: this.round,
      teamNums,
      success: fails === 0,
      fails,
      successTotal: this.successCount,
      failTotal: this.failCount,
    });
    if (this.failCount >= 3) {
      this.phase = 'ended';
      this.winner = 'bad';
      this._log('坏人完成 3 次破坏，坏人胜利！');
    } else if (this.successCount >= 3) {
      this.phase = 'assassinate';
      this._log('好人完成 3 次任务成功！刺客可以使用刺杀特权（也可放弃）。');
    } else {
      this.round += 1;
      this._advanceLeader();
      this.phase = 'team_select';
      this._resetRoundVote();
      const nextSize = teamSizes(this.players.length)[this.round - 1];
      this.teamSize = nextSize || this.teamSize;
      this._log(`进入第 ${this.round} 轮，队长是【${this._number(this.leaderId)}号】。`);
    }
    return { ok: true };
  }

  assassinate(requesterId, targetId) {
    if (this.phase === 'waiting' || this.phase === 'ended') return { ok: false, error: '现在不能刺杀。' };
    if (this.roles.get(requesterId) !== '刺客') return { ok: false, error: '只有刺客能刺杀。' };
    if (!targetId || targetId === requesterId) return { ok: false, error: '请选择一个其他玩家。' };
    const target = this._player(targetId);
    if (!target) return { ok: false, error: '目标不在这一局里。' };
    this.phase = 'ended';
    const hit = this.roles.get(targetId) === '梅林';
    this.winner = hit ? 'bad' : 'good';
    this._log(`刺客刺杀了【${target.number}号 ${target.name}】——${hit ? '正是梅林！' : '不是梅林。'}${hit ? '坏人' : '好人'}胜利！`);
    return { ok: true };
  }

  passAssassinate(requesterId) {
    if (this.phase !== 'assassinate') return { ok: false, error: '现在不是刺杀阶段。' };
    if (this.roles.get(requesterId) !== '刺客') return { ok: false, error: '只有刺客能放弃刺杀。' };
    this.phase = 'ended';
    this.winner = 'good';
    this._log('刺客放弃了刺杀，好人胜利！');
    return { ok: true };
  }

  reset(requesterId) {
    if (requesterId !== this.hostId) return { ok: false, error: '只有房主可以重置游戏。' };
    this._clearTable();
    this.phase = 'waiting';
    this._log('房主重置了游戏，大家回到大厅。');
    return { ok: true };
  }

  addChat(requesterId, raw) {
    const player = this._player(requesterId);
    if (!player) return { ok: false, error: '你不在房间里。' };
    const text = cleanChat(raw);
    if (!text) return { ok: false, error: '消息是空的。' };
    this.chat.push({ id: requesterId, number: player.number, name: player.name, text, at: Date.now() });
    if (this.chat.length > 60) this.chat.splice(0, this.chat.length - 60);
    return { ok: true };
  }

  _nightInfo(playerId) {
    const role = this.roles.get(playerId);
    const bad = this.players.filter((p) => BAD_ROLES.has(this.roles.get(p.id)));
    const badNums = bad.map((p) => p.number);
    const others = this.players.filter((p) => p.id !== playerId);
    if (role === '梅林') return [`你知道坏人编号：${badNums.join('、')}。`, '藏好自己，别让他们认出你。'];
    if (role === '派西维尔') {
      const nums = this.players
        .filter((p) => ['梅林', '莫甘娜'].includes(this.roles.get(p.id)))
        .map((p) => p.number)
        .sort((a, b) => a - b);
      return [`你看到：${nums.join('、')} 号（其中一个是梅林，一个是莫甘娜）。`, '观察谁在带节奏，分辨他们。'];
    }
    if (BAD_ROLES.has(role)) {
      const mates = bad.filter((p) => p.id !== playerId).map((p) => p.number);
      const lines = [mates.length ? `你的坏人同伴编号：${mates.join('、')}。` : '这一局你没有其他坏人同伴。'];
      if (role === '刺客') lines.push('你随时可以刺杀一人（点击顶部 🗡）：刺中梅林则坏人胜，刺错则好人胜。');
      return lines;
    }
    return ['你没有夜晚信息，靠推理。'];
  }

  view(playerId, now = Date.now()) {
    const me = this._player(playerId);
    if (!me) return null;
    const role = this.roles.get(playerId) || null;
    const n = this.players.length;
    return {
      phase: this.phase,
      round: this.round,
      leaderId: this.leaderId,
      teamSize: this.teamSize,
      teamPlan: teamSizes(n),
      proposedTeam: [...this.proposedTeam],
      votes: this.phase === 'vote' ? Object.keys(this.votes) : [],
      missionVotes: this.phase === 'mission' ? Object.keys(this.missionVotes) : [],
      successCount: this.successCount,
      failCount: this.failCount,
      rejectCount: this.rejectCount,
      winner: this.winner,
      hostId: this.hostId,
      players: this.players.map((p) => ({ id: p.id, name: p.name, number: p.number })),
      me: { id: me.id, name: me.name, number: me.number, role },
      nightInfo: role ? this._nightInfo(playerId) : [],
      voteDetail: this.voteDetail ? { ...this.voteDetail } : null,
      history: this.history.map((item) => ({ ...item })),
      log: this.log.slice(-40).map((item) => ({ ...item })),
      chat: this.chat.slice(-60).map((item) => ({ ...item })),
      allRoles: this.phase === 'ended'
        ? this.players.map((p) => ({ number: p.number, name: p.name, role: this.roles.get(p.id) }))
        : [],
      nightRemainingMs: this.phase === 'night' ? Math.max(0, this.nightDeadline - now) : 0,
      isHost: playerId === this.hostId,
      playerTotalInGame: n,
      playerCount: n,
    };
  }
}

export default AvalonEngine;
