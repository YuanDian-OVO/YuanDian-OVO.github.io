// 中国象棋 AI 的 Web Worker 外壳：把搜索放进后台线程，主线程只负责收结果。
import { chooseMove } from './ai.js';

self.onmessage = (ev) => {
  const data = ev.data || {};
  if (data.type !== 'think') return;
  try {
    const result = chooseMove(data.board, data.side, data.level);
    self.postMessage({ type: 'result', id: data.id, ...result });
  } catch (err) {
    self.postMessage({ type: 'error', id: data.id, message: String((err && err.message) || err) });
  }
};
