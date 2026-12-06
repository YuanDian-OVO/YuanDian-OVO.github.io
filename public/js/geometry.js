/* 几何助手 · DSL 求值 + 通用画布渲染（零依赖，浏览器直接加载） */
(function (global) {
  "use strict";

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function cross(a, b) { return a.x * b.y - a.y * b.x; }

  /* ---------- 参数系统 ----------
     一道题里的动点可能互相独立（「M 在 BC 上、N 在 AB 上」就是两个自由度）。
     以前所有动点共用一个 t，两个独立动点被强行绑定，最值必然算错。
     现在每个 driver 可以带 param 序号；没写 param 时默认共用参数 0（向后兼容）。 */
  var _laySig = null, _layCache = null;
  function paramIndex(dsl) {
    var drivers = [];
    (dsl.points || []).forEach(function (p) {
      if (p.kind === "driver" || p.kind === "dongdian") drivers.push(p);
    });
    var sig = drivers.map(function (p) {
      // 签名必须带上「这个动点在哪条线/哪个圆上」，否则两道题里同名的动点
      // （都叫 P、都写 param:0）会误命中上一次的缓存，量程和标签全跟着串。
      var onS = String(p.on || "") + (p.onCircle ? "C" + (p.onCircle.o || "") + (p.onCircle.through || "") : "");
      var segS = (p.from || "") + "-" + (p.to || "");
      return p.id + ":" + p.kind + ":" + (typeof p.param === "number" ? p.param : "-") +
        ":" + onS + ":" + segS + ":" + (p.speed || "") + ":" + (p.t0 || "");
    }).join("|") + "|" + (dsl.independent === true ? "i" : "s") + "|" + (dsl._linked === true ? "L" : "");
    if (_laySig === sig && _layCache) return _layCache;
    var keyToIdx = {}, count = 0, index = [];
    var explicit = drivers.some(function (p) { return typeof p.param === "number"; });
    var indep = dsl.independent === true;
    drivers.forEach(function (p, i) {
      var k = explicit ? String(typeof p.param === "number" ? p.param : 0) : (indep ? "d" + i : "s");
      if (!(k in keyToIdx)) keyToIdx[k] = count++;
      index.push(keyToIdx[k]);
    });
    var res = { drivers: drivers, count: Math.max(1, count), index: index };
    _laySig = sig; _layCache = res;
    return res;
  }
  function paramIndexOf(dsl, id) {
    var lay = paramIndex(dsl);
    for (var i = 0; i < lay.drivers.length; i++) if (lay.drivers[i].id === id) return lay.index[i];
    return -1;
  }
  // t 归一化成「每个参数一个值」的数组（单参数题传数字也照常可用）
  function toParamVec(dsl, t) {
    var lay = paramIndex(dsl), tv = [];
    for (var i = 0; i < lay.count; i++) {
      var v = Array.isArray(t) ? t[i] : t;
      tv.push(isFinite(v) ? v : 0);
    }
    return tv;
  }

  /* ---------- 点求值 ---------- */
  function evaluatePoints(dsl, t) {
    var pts = {};
    var list = dsl.points || [];
    var lay = paramIndex(dsl), pidx = {};
    lay.drivers.forEach(function (p, i) { pidx[p.id] = lay.index[i]; });
    var tv = toParamVec(dsl, t);
    // 1) 定点
    list.forEach(function (p) {
      if (p.kind === "fixed" || p.kind === "dingdian") pts[p.id] = { x: p.x || 0, y: p.y || 0 };
    });
    // 2) 动点 / 从动点（依赖解析，最多 12 轮）
    var guard = 0;
    while (guard++ < 12) {
      var progressed = false;
      list.forEach(function (p) {
        if (pts[p.id]) return;
        var v = null;
        if (p.kind === "driver" || p.kind === "dongdian") {
          var circ = driverCircle(dsl, p, pts);
          if (circ) {
            // 动点在圆上跑：参数是角度
            var ptc = tv[pidx[p.id] || 0] || 0;
            var deg = (p.deg0 || 0) + (p.dir || 1) * ptc;
            v = add(circ.o, rot(sub(circ.through, circ.o), deg));
          } else {
          var seg = String(p.on || "");
          var ids = Array.isArray(p.on) && p.on.length >= 2
            ? [String(p.on[0]), String(p.on[1])]           // 模型常写成 ["A","B"]
            : (seg.length === 2 ? [seg[0], seg[1]] : (p.from && p.to ? [p.from, p.to] : null));
          if (ids && pts[ids[0]] && pts[ids[1]]) {
            var s0 = ids[0], s1 = ids[1];
            if (p.from && pts[p.from] && pts[p.to]) { s0 = p.from; s1 = p.to; }
            var len = dist(pts[s0], pts[s1]);
            if (len > 1e-9) {
              var pt = tv[pidx[p.id] || 0] || 0;
              // 默认参数直接就是「走过的距离」，滑块拖到底即走完全程；
              // 只有题目给了速度/联动关系（dsl._linked）时才乘速度换算成时间。
              var step = dsl._linked === true ? (Math.abs(p.speed || 1) || 1) : 1;
              var d = clamp((p.t0 || 0) + (p.dir || 1) * step * pt, 0, len);
              var k = d / len;
              v = { x: pts[s0].x + (pts[s1].x - pts[s0].x) * k,
                    y: pts[s0].y + (pts[s1].y - pts[s0].y) * k };
            }
          }
          }
        } else if (p.kind === "follower" || p.kind === "congdong") {
          v = evalFollower(pts, p.def || "", p.id);
        }
        if (v) { pts[p.id] = v; progressed = true; }
      });
      if (!progressed) break;
    }
    return pts;
  }

  /* 动点在圆上跑时，线路不是线段而是圆：返回 {o, through} 两个坐标。
     支持三种写法：
       1. {"kind":"driver","onCircle":{"o":"O","through":"B"}}
       2. {"kind":"driver","circle":"O","through":"B"}
       3. {"kind":"driver","on":"circle"} —— 借用 dsl.circles[0]
     都没有就返回 null，按普通线段动点处理。 */
  function driverCircle(dsl, p, pts) {
    var o = null, t = null, c = p.onCircle || null;
    if (c && typeof c === "object") { o = c.o; t = c.through || c.t; }
    else if (p.circle) { o = p.circle; t = p.through || p.t; }
    else {
      var onS = String(p.on || "").toLowerCase();
      if (onS === "circle" || onS === "⊙" || onS === "圆") {
        var cc = (dsl.circles || [])[0];
        if (cc) { o = cc.o; t = cc.through; }
      }
    }
    if (!o || !t) return null;
    var O = pts[o] || findPoint(dsl, o);
    var T = pts[t] || findPoint(dsl, t);
    if (!O || !T) return null;
    if (dist(O, T) < 1e-9) return null;
    return { o: O, through: T, ids: [o, t] };
  }

  /* ---------- 向量小工具 ---------- */
  function add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }  function mul(a, k) { return { x: a.x * k, y: a.y * k }; }
  function dot(a, b) { return a.x * b.x + a.y * b.y; }
  function unit(a) { var L = Math.hypot(a.x, a.y) || 1; return { x: a.x / L, y: a.y / L }; }
  function perpOf(a) { return { x: -a.y, y: a.x }; }
  function lerp(a, b, r) { return { x: a.x + (b.x - a.x) * r, y: a.y + (b.y - a.y) * r }; }
  function rot(a, deg) {
    var r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
  }

  function foot(p, a, b) {
    var d = sub(b, a), L2 = d.x * d.x + d.y * d.y;
    if (L2 < 1e-9) return { x: a.x, y: a.y };
    var k = ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / L2;
    return { x: a.x + d.x * k, y: a.y + d.y * k };
  }

  /* ---------- 构造原语（从动点不再是猜出来的坐标，而是算出来的） ---------- */
  function lineLine(p, q, r, s) {           // 直线 pq ∩ 直线 rs
    var d1 = sub(q, p), d2 = sub(s, r), den = cross(d1, d2);
    if (Math.abs(den) < 1e-12) return null; // 平行或重合
    var k = cross(sub(r, p), d2) / den;
    return { x: p.x + d1.x * k, y: p.y + d1.y * k };
  }

  function circleLine(o, through, a, b, idx) {   // 圆(o,|o through|) ∩ 直线 ab
    var R = dist(o, through), d = sub(b, a), f = sub(o, a);
    var A = dot(d, d); if (A < 1e-12) return null;
    // |a + d·k - o|² = R²  →  A·k² - 2(d·f)k + |f|² - R² = 0
    var B = -2 * dot(d, f), C = dot(f, f) - R * R;
    var disc = B * B - 4 * A * C; if (disc < -1e-9) return null;
    var sq = Math.sqrt(Math.max(0, disc));
    var u = [(-B - sq) / (2 * A), (-B + sq) / (2 * A)].sort(function (m, n) { return m - n; });
    var k = u[idx ? 1 : 0];
    return { x: a.x + d.x * k, y: a.y + d.y * k };
  }

  function circleCircle(o1, t1, o2, t2, idx) {   // 两圆交点
    var r1 = dist(o1, t1), r2 = dist(o2, t2), d = dist(o1, o2);
    if (d < 1e-12 || d > r1 + r2 || d < Math.abs(r1 - r2)) return null;
    var a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    var h2 = r1 * r1 - a * a; if (h2 < 0) h2 = 0;
    var h = Math.sqrt(h2);
    var u = unit(sub(o2, o1)), base = add(o1, mul(u, a)), off = mul(perpOf(u), h);
    return idx ? add(base, off) : sub(base, off);
  }

  /* 圆(o,|o-t|) ∩ 直线 ab，排除与点 x 重合的那个解 —— 对应「直线 AB 与圆交于另一点 P」 */
  function circleLineOther(o, t, a, b, x) {
    var R = dist(o, t), d = sub(b, a), f = sub(o, a);
    var A = dot(d, d); if (A < 1e-12) return null;
    var B = -2 * dot(d, f), C = dot(f, f) - R * R;
    var disc = B * B - 4 * A * C; if (disc < -1e-9) return null;
    var sq = Math.sqrt(Math.max(0, disc));
    var k1 = (-B - sq) / (2 * A), k2 = (-B + sq) / (2 * A);
    var p1 = { x: a.x + d.x * k1, y: a.y + d.y * k1 };
    var p2 = { x: a.x + d.x * k2, y: a.y + d.y * k2 };
    var e1 = dist(p1, x), e2 = dist(p2, x);
    if (Math.abs(e1 - e2) < 1e-9) return null;   // 相切，无「另一点」
    return e1 > e2 ? p1 : p2;
  }

  /* 从圆外一点 p 作圆(o,|o-t|) 的切点，idx 选两个切点之一 */
  function tangentPoint(o, t, p, idx) {
    var R = dist(o, t), D = dist(o, p);
    if (D < R - 1e-9) return null;
    if (Math.abs(D - R) < 1e-9) return { x: p.x, y: p.y };
    var mid = lerp(o, p, 0.5);                  // 切点在以 OP 为直径的圆上
    return circleCircle(o, t, mid, p, idx);
  }

  var OPS = {
    midpoint: function (a) { return pt(a, 0, 1) ? lerp(a[0], a[1], 0.5) : null; },
    centroid: function (a) {
      return pt(a, 0, 1, 2) ? { x: (a[0].x + a[1].x + a[2].x) / 3, y: (a[0].y + a[1].y + a[2].y) / 3 } : null;
    },
    foot: function (a) { return pt(a, 0, 1, 2) ? foot(a[0], a[1], a[2]) : null; },
    reflect: function (a) {
      if (!pt(a, 0, 1, 2)) return null;
      var f = foot(a[0], a[1], a[2]);
      return { x: 2 * f.x - a[0].x, y: 2 * f.y - a[0].y };
    },
    ratio: function (a) { return num(a, 0) && pt(a, 1, 2) ? lerp(a[1], a[2], a[0]) : null; },
    extend: function (a) { return pt(a, 0, 1) && num(a, 2) ? lerp(a[0], a[1], a[2]) : null; },
    lineline: function (a) { return pt(a, 0, 1, 2, 3) ? lineLine(a[0], a[1], a[2], a[3]) : null; },
    intersect: function (a) { return OPS.lineline(a); },
    circleline: function (a) {
      return pt(a, 0, 1, 2, 3) ? circleLine(a[0], a[1], a[2], a[3], num(a, 4) ? a[4] : 0) : null;
    },
    circlecircle: function (a) {
      return pt(a, 0, 1, 2, 3) ? circleCircle(a[0], a[1], a[2], a[3], num(a, 4) ? a[4] : 0) : null;
    },
    para: function (a) {                       // 过 P 作 AB 的平行线，取该线上与 AB 等长的一点
      return pt(a, 0, 1, 2) ? add(a[0], sub(a[2], a[1])) : null;
    },
    perp: function (a) {                       // 过 P 作 AB 的垂线，取该线上与 AB 等长的一点
      return pt(a, 0, 1, 2) ? add(a[0], perpOf(sub(a[2], a[1]))) : null;
    },
    oncircle: function (a) {                   // 圆(O,P) 上把 OP 转 deg 度
      return pt(a, 0, 1) && num(a, 2) ? add(a[0], rot(sub(a[1], a[0]), a[2])) : null;
    },
    rotate: function (a) {                     // 把 P 绕点 O 旋转 deg 度（正=逆时针，负=顺时针）
      return pt(a, 0, 1) && num(a, 2) ? add(a[1], rot(sub(a[0], a[1]), a[2])) : null;
    },
    // 以 AB 为斜边的等腰直角三角形的直角顶点：mid(AB) ± perp(AB)/2。
    // idx=0/1 选 AB 的两侧。模型常把它误写成 rotate(A,B,45)，那样顶点不在斜边的等腰直角位置上。
    isoright: function (a) {
      if (!pt(a, 0, 1)) return null;
      var mid = lerp(a[0], a[1], 0.5);
      var half = mul(perpOf(sub(a[1], a[0])), 0.5);
      var idx = num(a, 2) ? a[2] : 0;
      return idx ? add(mid, half) : sub(mid, half);
    },
    isorighttri: function (a) { return OPS.isoright(a); },
    circlelineother: function (a) {            // 圆(o,t) ∩ 直线 ab，排除与点 x 重合的解（x 省略则排除 b）
      if (!pt(a, 0, 1, 2, 3)) return null;
      var x = isPt(a[4]) ? a[4] : a[3];
      return circleLineOther(a[0], a[1], a[2], a[3], x);
    },
    tangentpoint: function (a) {               // 从 p 作圆(o,t) 的切点
      return pt(a, 0, 1, 2) ? tangentPoint(a[0], a[1], a[2], num(a, 3) ? a[3] : 0) : null;
    },
    translate: function (a) {                  // P + (B-A)
      return pt(a, 0, 1, 2) ? add(a[0], sub(a[2], a[1])) : null;
    },
    diston: function (a) {                     // 线段 AB 上取一点，使 A 到它的距离 = |PQ|
      if (!pt(a, 0, 1, 2, 3)) return null;
      var u = unit(sub(a[1], a[0])), d = dist(a[2], a[3]);
      if (!u || !isFinite(d)) return null;
      return add(a[0], mul(u, d));
    },
    distonfrom: function (a) {                 // 同 diston：从**第一个**参数起量（名字里的 from 就是第一个点）
      return OPS.diston(a);
    },
    distonto: function (a) {                   // 线段 AB 上取一点，使 B 到它的距离 = |PQ|
      if (!pt(a, 0, 1, 2, 3)) return null;
      var u = unit(sub(a[0], a[1])), d = dist(a[2], a[3]);
      if (!u || !isFinite(d)) return null;
      return add(a[1], mul(u, d));
    }
  };

  function isPt(v) { return v && typeof v.x === "number" && typeof v.y === "number"; }
  function pt(a, i0, i1, i2, i3) {
    var idx = [i0, i1, i2, i3];
    for (var i = 0; i < idx.length; i++) {
      if (idx[i] === undefined) continue;
      if (!isPt(a[idx[i]])) return false;
    }
    return true;
  }
  function num(a, i) { return typeof a[i] === "number" && isFinite(a[i]); }

  /* 按逗号切分，忽略括号内的逗号 */
  function splitArgs(s) {
    var out = [], depth = 0, cur = "";
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      if (c === "," && depth === 0) { out.push(cur.trim()); cur = ""; }
      else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
  }

  /* 求值一个参数：可以是点 id、数字，或嵌套构造表达式 */
  function evalArg(s, pts, depth) {
    if (depth > 8) return null;
    var txt = String(s || "").trim();
    if (!txt) return null;
    if (/^-?\d+(\.\d+)?$/.test(txt)) return parseFloat(txt);
    if (isPt(pts[txt])) return pts[txt];
    var m = txt.match(/^([a-zA-Z][a-zA-Z0-9_]*)\s*\((.*)\)$/);
    if (!m) return null;
    var fn = OPS[m[1].toLowerCase()];
    if (!fn) return null;
    var inner = splitArgs(m[2]).map(function (t) { return evalArg(t, pts, depth + 1); });
    if (inner.some(function (v) { return v === null || v === undefined; })) return null;
    try { return fn(inner) || null; } catch (e) { return null; }
  }

  /* 解析 "circleLine(A,C,D,para(D,A,C),1)" 这类构造表达式 */
  function evalFollower(pts, def, selfId) {
    var m = String(def || "").trim().match(/^([a-zA-Z][a-zA-Z0-9_]*)\s*\((.*)\)$/);
    if (!m) return null;
    var fn = OPS[m[1].toLowerCase()];
    if (!fn) return null;
    // 自引用防护：def 里出现自己的 id 就无法求值（模型常见错误，如 E 引用 E）
    if (selfId) {
      var tokens = String(def).match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
      for (var i = 1; i < tokens.length; i++) {
        if (tokens[i] === selfId) return null;
      }
    }
    var args = splitArgs(m[2]).map(function (t) { return evalArg(t, pts, 0); });
    if (!args.length || args.some(function (v) { return v === null || v === undefined; })) return null;
    try {
      var v = fn(args);
      return isPt(v) ? v : null;
    } catch (e) { return null; }
  }

  /* 诊断：哪些点求不出来、哪些点互相重合（帮助定位模型给出的错误构造） */
  // 哪些点真的在动：driver 一定在动；follower 只有依赖链上有动点时才动。
  // 用途：① diagnose 不把「t=0 恰好重合」误报成错误；
  //      ② 把 midpoint(B,C) 这种「由定点构造出来、其实纹丝不动」的点按定点显示——
  //         用户看到 E 是 BC 中点却被涂成从动点紫色，会以为识别错了。
  function movingIds(dsl) {
    var moving = {};
    (dsl.points || []).forEach(function (p) {
      if (p.kind === "driver" || p.kind === "dongdian") moving[p.id] = true;
    });
    for (var pass = 0; pass < 8; pass++) {
      var grew = false;
      (dsl.points || []).forEach(function (p) {
        if (!p || moving[p.id] || (p.kind !== "follower" && p.kind !== "congdong") || !p.def) return;
        var toks = String(p.def).match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
        for (var k = 1; k < toks.length; k++) {
          if (moving[toks[k]]) { moving[p.id] = true; grew = true; break; }
        }
      });
      if (!grew) break;
    }
    return moving;
  }

  // 点「显示成什么类型」：drive 出来的才是动点，构造出来但依赖全定点的是定点
  function displayKind(dsl, p, moving) {
    var k = p.kind === "dongdian" ? "driver" : p.kind === "congdong" ? "follower"
          : p.kind === "dingdian" ? "fixed" : p.kind;
    if (k === "fixed") return "fixed";
    if (!moving) moving = movingIds(dsl);
    if (moving[p.id]) return k === "driver" ? "driver" : "follower";
    return "fixed";
  }

  function diagnose(dsl) {
    var pts = evaluatePoints(dsl, 0);
    var missing = [], coincident = [];
    var moving = movingIds(dsl);
    (dsl.points || []).forEach(function (p) {
      if (!pts[p.id]) missing.push(p.id);
    });
    // 依赖动点的从动点本身也在动，t=0 时它们恰好与某个顶点重合是正常现象
    // （例如 |DE|=边长 时 F 正好落在 C），不能报成「点重合」错误。
    var ids = Object.keys(pts);
    for (var i = 0; i < ids.length; i++) {
      for (var j = i + 1; j < ids.length; j++) {
        if (moving[ids[i]] || moving[ids[j]]) continue;
        if (dist(pts[ids[i]], pts[ids[j]]) < 1e-6) coincident.push(ids[i] + "=" + ids[j]);
      }
    }
    return { missing: missing, coincident: coincident };
  }

  /* ---------- 目标量 ---------- */
  function angleAt(vx, p, q) {
    var u1 = { x: p.x - vx.x, y: p.y - vx.y }, u2 = { x: q.x - vx.x, y: q.y - vx.y };
    var n1 = Math.hypot(u1.x, u1.y), n2 = Math.hypot(u2.x, u2.y);
    if (n1 < 1e-9 || n2 < 1e-9) return 0;
    var cs = (u1.x * u2.x + u1.y * u2.y) / (n1 * n2);
    return Math.acos(Math.max(-1, Math.min(1, cs))) * 180 / Math.PI;
  }

  /* ---------- 目标量：真正的表达式求值 ----------
     老实现只用三条正则抓「单个」area()/len()/angle()：题目写成
     len(P,E)+len(P,C)（「PE + PC 的最小值」）就被截成单项，最值算出来是 0.71 这种胡话。
     这里换成一个小型递归下降求值器：支持 + - * / ^、括号、一元负号，
     以及 len/area/angle 的任意组合与 sqrt/abs/min/max。 */
  var _exprCache = Object.create(null);

  function parseExpr(src) {
    var s = String(src || "");
    var i = 0;
    function ws() { while (i < s.length && /\s/.test(s[i])) i++; }
    function expr() {
      var node = term();
      for (;;) {
        ws();
        var c = s[i];
        if (c !== "+" && c !== "-") return node;
        i++; node = { t: "bin", op: c, a: node, b: term() };
      }
    }
    function term() {
      var node = unary();
      for (;;) {
        ws();
        var c = s[i];
        if (c !== "*" && c !== "/") return node;
        i++; node = { t: "bin", op: c, a: node, b: unary() };
      }
    }
    function unary() {
      ws();
      if (s[i] === "-") { i++; return { t: "neg", a: unary() }; }
      if (s[i] === "+") { i++; return unary(); }
      return power();
    }
    function power() {
      var node = atom();
      ws();
      if (s[i] === "^") { i++; return { t: "bin", op: "^", a: node, b: unary() }; }
      return node;
    }
    function atom() {
      ws();
      var c = s[i];
      if (c === undefined) return { t: "bad" };
      if (c === "(") { i++; var inner = expr(); ws(); if (s[i] === ")") i++; return inner; }
      if ((c >= "0" && c <= "9") || c === ".") {
        var st = i;
        while (i < s.length && ((s[i] >= "0" && s[i] <= "9") || s[i] === ".")) i++;
        return { t: "num", v: parseFloat(s.slice(st, i)) };
      }
      if (/[A-Za-z_]/.test(c)) {
        var st2 = i;
        while (i < s.length && /[A-Za-z0-9_]/.test(s[i])) i++;
        var name = s.slice(st2, i);
        ws();
        if (s[i] === "(") {
          i++;
          var args = [];
          ws();
          if (s[i] === ")") { i++; return { t: "call", name: name.toLowerCase(), args: args }; }
          for (;;) {
            args.push(expr());
            ws();
            if (s[i] === ",") { i++; continue; }
            if (s[i] === ")") { i++; break; }
            return { t: "bad" };
          }
          return { t: "call", name: name.toLowerCase(), args: args };
        }
        return { t: "ident", name: name };
      }
      i++;
      return { t: "bad" };
    }
    var ast = expr();
    ws();
    if (i < s.length || !ast) return null;       // 有残留 / 空表达式 → 不合法
    var broken = false;
    (function walk(n) {
      if (!n || broken) return;
      if (n.t === "bad") { broken = true; return; }
      if (n.a) walk(n.a);
      if (n.b) walk(n.b);
      (n.args || []).forEach(walk);
    })(ast);
    return broken ? null : ast;                  // "len(P,E)+" 这种残句必须判死
  }

  function asNum(v) { return typeof v === "number" ? v : NaN; }
  function asPoint(v, pts) {
    if (v && typeof v === "object" && typeof v.x === "number") return v;
    if (typeof v === "string" && pts && pts[v]) return pts[v];
    return null;
  }
  /* len(AB) 这种把两个字母写在一起的写法：展开成点 */
  function ptsOfArgs(args, pts, n) {
    if (args.length === 1 && typeof args[0] === "string" && args[0].length === n) {
      var out = [], i;
      for (i = 0; i < n; i++) out.push(pts[args[0][i]] || null);
      return out;
    }
    if (args.length !== n) return null;
    for (var k = 0; k < n; k++) if (!asPoint(args[k], pts)) return null;
    return args.slice(0, n);
  }

  var EXPR_FUNCS = {
    len: function (args, pts) {
      var p = ptsOfArgs(args, pts, 2);
      return p && p[0] && p[1] ? dist(p[0], p[1]) : NaN;
    },
    dist: function (args, pts) { return EXPR_FUNCS.len(args, pts); },
    area: function (args, pts) {
      var p = ptsOfArgs(args, pts, 3);
      if (!p || !p[0] || !p[1] || !p[2]) return NaN;
      return Math.abs(cross(sub(p[1], p[0]), sub(p[2], p[0]))) / 2;
    },
    angle: function (args, pts) {
      var p = ptsOfArgs(args, pts, 3);            // angle(X,Y,Z) = ∠XYZ，顶点在中间
      if (!p || !p[0] || !p[1] || !p[2]) return NaN;
      return angleAt(p[1], p[0], p[2]);
    },
    sqrt: function (args) { var x = asNum(args[0]); return x < 0 ? NaN : Math.sqrt(x); },
    abs: function (args) { return Math.abs(asNum(args[0])); },
    pow: function (args) { return Math.pow(asNum(args[0]), asNum(args[1])); },
    min: function (args) { var v = args.map(asNum); return v.some(function (x) { return !isFinite(x); }) ? NaN : Math.min.apply(null, v); },
    max: function (args) { var v = args.map(asNum); return v.some(function (x) { return !isFinite(x); }) ? NaN : Math.max.apply(null, v); }
  };

  function evalNode(node, pts) {
    if (!node) return NaN;
    if (node.t === "num") return node.v;
    if (node.t === "ident") {
      if (pts && pts[node.name]) return pts[node.name];
      return node.name;                            // 保留字母串，交给 len/area/angle 解释
    }
    if (node.t === "neg") return -asNum(evalNode(node.a, pts));
    if (node.t === "bin") {
      var x = asNum(evalNode(node.a, pts)), y = asNum(evalNode(node.b, pts));
      if (!isFinite(x) || !isFinite(y)) return NaN;
      if (node.op === "+") return x + y;
      if (node.op === "-") return x - y;
      if (node.op === "*") return x * y;
      if (node.op === "/") return y === 0 ? NaN : x / y;
      if (node.op === "^") return Math.pow(x, y);
      return NaN;
    }
    if (node.t === "call") {
      var fn = EXPR_FUNCS[node.name];
      if (!fn) return NaN;
      var args = node.args.map(function (n) { return evalNode(n, pts); });
      try { return fn(args, pts); } catch (e) { return NaN; }
    }
    return NaN;
  }

  function exprFn(expr) {
    var key = String(expr || "");
    if (key in _exprCache) return _exprCache[key];
    var ast = parseExpr(key);
    var fn = ast ? function (pts) { return asNum(evalNode(ast, pts)); } : null;
    _exprCache[key] = fn;
    return fn;
  }

  function objective(dsl, t) {
    var expr = (dsl.objective && dsl.objective.expr) || "";
    if (!String(expr).trim()) return 0;             // 证明题没有目标量
    var fn = exprFn(expr);
    if (!fn) return 0;                              // 表达式不合法：退回 0，由校验兜底
    var v = NaN;
    try { v = fn(evaluatePoints(dsl, t)); } catch (e) { v = NaN; }
    return isFinite(v) ? v : NaN;
  }

  function objectiveUnit(dsl) {
    var expr = (dsl.objective && dsl.objective.expr) || "";
    return /angle\s*\(|∠/i.test(expr) ? "°" : "";
  }

  /* 供服务端校验 objective.expr：能不能算 */
  function checkExpr(expr) {
    var s = String(expr || "").trim();
    if (!s) return { ok: false, error: "objective.expr 为空" };
    var ast = parseExpr(s);
    if (!ast) return { ok: false, error: "objective.expr 不是合法表达式：" + s };
    var names = [];
    (function walk(n) {
      if (!n) return;
      if (n.t === "call") names.push(n.name);
      if (n.a) walk(n.a);
      if (n.b) walk(n.b);
      (n.args || []).forEach(walk);
    })(ast);
    var unknown = names.filter(function (n) { return !EXPR_FUNCS[n]; });
    if (unknown.length) return { ok: false, error: "objective.expr 里有不认识的函数：" + unknown.join("、") };
    return { ok: true, unit: /angle\s*\(|∠/i.test(s) ? "°" : "" };
  }

  /* ---------- 题面数字核验 ----------
     引擎只负责把图按 DSL 画出来，画出来的数对不对从来没人管：
     题面写「弦 CD = 8」，模型把这条弦画成了过圆心的直径（10），界面照样自信地报 10.000。
     这里把题面给出的长度/角度和实际作图对一遍，对不上就明说「题给 8，画出来 10」。 */
  /* 题面里的数不只有十进制：`AB = 2√3`、`AC = √5`、`sin` 之类都常见。
     旧写法用 /[0-9]+(\.[0-9]+)?/ 只吃到 `2`，于是「2√3」被当成 2，
     校验就会硬说「图算出来 3.46 和题面 2 不符」—— 自己造出来的假告警。
     这里把 √、分数、带根号的系数都吃进去。 */
  function parseStatedNum(src) {
    var t = String(src || "").replace(/\s+/g, "").replace(/[×xX*]/g, "*").replace(/÷/g, "/");
    if (!t) return NaN;
    // 把 √ 换成 sqrt，√3 → sqrt(3)；2√3 → 2*sqrt(3)
    t = t.replace(/√\s*\(?([0-9]+(?:\.[0-9]+)?)\)?/g, function (_, n) { return "sqrt(" + n + ")"; });
    if (!/^[0-9+\-*/().sqrt]+$/.test(t)) return NaN;
    try {
      // 只允许数字与 + - * / ( ) 和 sqrt，用 Function 求值前已做白名单
      var v = Function('"use strict";return (' + t + ");")();
      return typeof v === "number" && isFinite(v) ? v : NaN;
    } catch (e) { return NaN; }
  }

  function auditNumbers(dsl, texts) {
    var out = [];
    if (!dsl) return out;
    var pts = {};
    try { pts = evaluatePoints(dsl, 0); } catch (e) { pts = {}; }
    var txt = Array.isArray(texts)
      ? texts.map(function (t) { return Array.isArray(t) ? t.join("；") : (t || ""); }).join("；")
      : String(texts || "");
    if (!txt) return out;

    /* 动点题的 t=0 只是「随便挑的一个位置」，不能拿它判题面对不对：
       题10 里 t=0 时 E 恰好落在 A 上，CD 自然等于 0，于是「CD=8」被误报成矛盾。
       正确语义是「这张图能不能画出题面说的样子」——沿参数扫一遍，任一处对得上就算对。
       扫不到再报，并给出最接近的那一处。 */
    var cands = [pts];
    if (hasDriver(dsl)) {
      var dm = domains(dsl);
      var N = 60, k, j;
      for (k = 0; k < dm.length; k++) {
        var lo = dm[k][0], hi = dm[k][1];
        for (j = 0; j <= N; j++) {
          var tv = [];
          for (var z = 0; z < dm.length; z++) tv.push(z === k ? lo + (hi - lo) * j / N : dm[z][0]);
          try { cands.push(evaluatePoints(dsl, tv)); } catch (e2) { }
        }
      }
    }
    function bestOf(fn, target) {
      var best = null, bestD = Infinity;
      for (var i = 0; i < cands.length; i++) {
        var v = fn(cands[i]);
        if (!isFinite(v)) continue;
        var dd = Math.abs(v - target);
        if (dd < bestD) { bestD = dd; best = v; }
      }
      return { val: best, diff: bestD };
    }

    var seen = Object.create(null);
    function push(item) {
      var k = item.kind + ":" + item.name;
      if (seen[k]) return;
      seen[k] = 1;
      out.push(item);
    }

    // 值可以是 8、2.5、2√3、√5、3/2 —— 只认小数会把 "AB = 2√3" 读成 2。
    var m, reLen = /([A-Z]{2})\s*[=＝]\s*(√\s*[0-9]+(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?\s*√\s*[0-9]+(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?(?:\s*\/\s*[0-9]+(?:\.[0-9]+)?)?)/g;
    while ((m = reLen.exec(txt)) !== null) {
      // 「∠EAF = 45°」里的 "AF = 45" 不是长度！前面还挨着一个字母就说明它是角度名的后两位。
      if (m.index > 0 && /[A-Z∠]/.test(txt.charAt(m.index - 1))) continue;
      // 「求证 BD=2CF」里的 "BD = 2" 也不是长度——2 后面还跟着 CF，是「2 倍 CF」，
      // 拿 2 去比会把证明题报成假矛盾。数值后紧跟字母就是倍数表达式，跳过。
      var _tail = txt.slice(m.index + m[0].length).replace(/^\s+/, "");
      if (/^[A-Z]/.test(_tail)) continue;   // 大写字母=点名（BD=2CF）；小写单位（3cm）不拦
      var a = m[1][0], b = m[1][1], stated = parseStatedNum(m[2]);
      if (!(pts[a] && pts[b]) || !isFinite(stated) || stated <= 0) continue;
      var toll = Math.max(0.02, stated * 0.03);
      var got = bestOf(function (P) { return P[a] && P[b] ? dist(P[a], P[b]) : NaN; }, stated);
      if (got.val === null) continue;
      if (got.diff <= toll) continue;
      var actual = got.val;
      var hint = "";
      (dsl.circles || []).forEach(function (c) {
        if (hint || !c) return;
        var o = pts[c.o || c.center], t = pts[c.through || c.t];
        if (!o || !t) return;
        var R = dist(o, t);
        if (R < 1e-9) return;
        var onA = Math.abs(dist(pts[a], o) - R) < R * 0.02;
        var onB = Math.abs(dist(pts[b], o) - R) < R * 0.02;
        if (onA && onB && Math.abs(actual - 2 * R) < R * 0.02 && stated < 2 * R * 0.98) {
          hint = "题给的 " + m[1] + " = " + stated + " 是弦，却被画成了过圆心的直径（" + (2 * R).toFixed(2) +
            "）；圆心到这条弦的距离应是 " + Math.sqrt(Math.max(0, R * R - stated * stated / 4)).toFixed(2) +
            "，两个交点对应两个解。";
        }
      });
      push({ kind: "len", name: m[1], stated: stated, actual: actual, hint: hint });
    }

    var m2, reAng = /∠\s*([A-Z]{3})\s*[=＝]\s*([0-9]+(?:\.[0-9]+)?)/g;
    while ((m2 = reAng.exec(txt)) !== null) {
      var id = m2[1], st = parseFloat(m2[2]);
      var p1 = pts[id[0]], p2 = pts[id[1]], p3 = pts[id[2]];
      if (!p1 || !p2 || !p3 || !isFinite(st)) continue;
      var ga = bestOf(function (P) {
        return P[id[0]] && P[id[1]] && P[id[2]] ? angleAt(P[id[1]], P[id[0]], P[id[2]]) : NaN;
      }, st);
      if (ga.val === null || ga.diff <= 0.5) continue;
      push({ kind: "angle", name: "∠" + id, stated: st, actual: ga.val, hint: "" });
    }
    return out;
  }

  /* ---------- 多解分支 ----------
     交点类构造（circleLine / circleCircle / tangentPoint）都带一个 idx 参数，
     决定取哪一个交点。「E 在圆心左侧还是右侧」这种双解，本质上就是这个 idx 的两支。
     这里把每个可翻转的 idx 枚举出来，得到几何上互相独立的几支解；
     界面据此给出「解 1 / 解 2」，而不是只秀一支。 */
  var _BRANCH_IDX = { circleline: 4, circlecircle: 4, tangentpoint: 3 };

  function defParts(def) {
    var m = String(def || "").match(/^\s*([A-Za-z][A-Za-z0-9_]*)\s*\(([\s\S]*)\)\s*$/);
    if (!m) return null;
    return { op: m[1], name: m[1].toLowerCase(), args: splitArgs(m[2]) };
  }

  function branchSlots(dsl) {
    var out = [];
    (dsl.points || []).forEach(function (p) {
      if (!p || p.kind !== "follower" || !p.def || p.noBranch === true) return;
      var d = defParts(p.def);
      if (!d) return;
      if (!(d.name in _BRANCH_IDX)) return;
      out.push({ id: p.id, name: d.name, idx: _BRANCH_IDX[d.name] });
    });
    return out;
  }

  function setBranch(dsl, id, pick) {
    var clone = JSON.parse(JSON.stringify(dsl));
    (clone.points || []).forEach(function (p) {
      if (!p || p.id !== id || p.kind !== "follower" || !p.def) return;
      var d = defParts(p.def);
      if (!d || !(d.name in _BRANCH_IDX)) return;
      var pos = _BRANCH_IDX[d.name];
      var args = d.args.slice();
      while (args.length <= pos) args.push("0");
      // pick 是真值语义：true 表示「翻到另一支」，false 表示回到原支。
      // 直接写 0/1 会让「本来取 idx 1 的点」翻不动（写 1 等于没改）。
      var now = parseInt(args[pos], 10);
      if (!isFinite(now)) now = 0;
      args[pos] = String(pick ? (now ? 0 : 1) : now);
      p.def = d.op + "(" + args.join(",") + ")";
    });
    return clone;
  }

  function variants(dsl) {
    var res = [], seen = Object.create(null);
    if (!dsl) return res;
    function sig(pts) {
      return Object.keys(pts).sort().map(function (k) {
        return k + ":" + pts[k].x.toFixed(3) + "," + pts[k].y.toFixed(3);
      }).join("|");
    }
    function consider(d) {
      var pts = {};
      try { pts = evaluatePoints(d, 0); } catch (e) { pts = {}; }
      var miss = (d.points || []).filter(function (p) { return p && !pts[p.id]; });
      if (miss.length) return;                    // 这一支根本解不出来，不算一种解
      /* 翻转交点常常把两个本该不同的点并到一处（C 和 D 重合、弦长塌成 0）。
         这种「解」是退化图形，不是题目的另一解，必须丢掉，
         否则界面会列出「解 2：CD = 0」这种胡话。 */
      var ids = Object.keys(pts), a, b;
      for (a = 0; a < ids.length; a++) {
        for (b = a + 1; b < ids.length; b++) {
          if (dist(pts[ids[a]], pts[ids[b]]) < 1e-6) return;
        }
      }
      var k = sig(pts);
      if (seen[k]) return;                         // 翻转后几何完全一样 → 不是新解
      seen[k] = 1;
      var v = NaN;
      try { v = objective(d, 0); } catch (e) { v = NaN; }
      var answer = v;
      if (hasDriver(d)) {
        var pk = null;
        try { pk = peak(d); } catch (e) { pk = null; }
        if (pk && isFinite(pk.v)) answer = pk.v;
      }
      res.push({ dsl: d, objective: v, answer: answer });
    }
    consider(dsl);
    var slots = branchSlots(dsl);
    var n = Math.min(slots.length, 3);             // 最多 3 个可翻转交点 → 8 支
    for (var mask = 1; mask < (1 << n) && res.length < 8; mask++) {
      var cur = dsl;
      for (var b = 0; b < n; b++) if (mask & (1 << b)) cur = setBranch(cur, slots[b].id, 1);
      consider(cur);
    }
    res.forEach(function (r, i) { r.label = "解 " + (i + 1); });
    return res;
  }

  /* ---------- 约束求解：让「求 AE 使 CD = 8」这类题真的能出两个解 ----------
     几何题里一大类问法是「已知某个量等于某值，求另一个量」——
     题10（⊙O 半径 5，直径 AB⊥弦 CD 于 E，CD=8，求 AE）就是典型，答案有两个。
     老引擎完全没有这个概念：它只会把模型编出来的一个坐标画出来，于是永远只有一支。
     这里把约束 expr = value 沿参数扫一遍找根（扫描 + 二分），每个根就是一支解。 */
  function constraintOf(dsl) {
    var c = dsl && dsl.constraint;
    if (!c) return null;
    var expr = typeof c === "string" ? c : (c.expr || "");
    if (!String(expr).trim()) return null;
    var fn = exprFn(expr);
    if (!fn) return null;
    var val = typeof c === "string" ? 0 : c.value;
    if (typeof val !== "number" || !isFinite(val)) return null;
    return { fn: fn, value: val, expr: String(expr), label: c.label || String(expr) };
  }

  function solveConstraint(dsl, opts) {
    var con = constraintOf(dsl);
    if (!con || !hasDriver(dsl)) return [];
    opts = opts || {};
    var res = [];
    var lay = paramIndex(dsl), dm = domains(dsl);
    var tol = opts.tol !== undefined ? opts.tol : 1e-4;
    function f(tv) {
      var v = NaN;
      try { v = con.fn(evaluatePoints(dsl, tv)); } catch (e) { v = NaN; }
      return isFinite(v) ? v - con.value : NaN;
    }
    function bisect(lo, hi, flo) {
      for (var k = 0; k < 80; k++) {
        var mid = (lo + hi) / 2, fm = f(mid);
        if (!isFinite(fm)) return null;
        if (Math.abs(fm) < 1e-12) return mid;
        if ((flo < 0) === (fm < 0)) { lo = mid; flo = fm; } else { hi = mid; }
      }
      return (lo + hi) / 2;
    }
    function record(tv) {
      var r = f(tv);
      if (!isFinite(r) || Math.abs(r) > Math.max(tol, Math.abs(con.value) * 1e-4)) return;
      for (var q = 0; q < res.length; q++) {
        var a = res[q].tv, b = tv, same = true;
        for (var z = 0; z < a.length; z++) if (Math.abs(a[z] - b[z]) > 1e-4) same = false;
        if (same) return;
      }
      var ans = objective(dsl, tv);
      res.push({ tv: tv.slice(), value: con.value, answer: ans, solution: tv.slice() });
    }
    var N = 800, i;
    /* 先判「这个约束是不是白写的」。
       题1 就是这样：F 是用 rotate(E,A,45) 造出来的，∠EAF 恒等于 45°，
       于是 f(t) ≡ 0，扫 800 个点全是解 —— 界面会摆出 801 个「解」。
       约束恒成立时它不带来任何信息，答案要看目标量本身（这题是定值 8）。 */
    var hit = 0, probe = 0;
    if (lay.count === 1) {
      for (i = 0; i <= 40; i++) {
        var pt0 = dm[0][0] + (dm[0][1] - dm[0][0]) * i / 40, fp = f([pt0]);
        if (!isFinite(fp)) continue;
        probe++;
        if (Math.abs(fp) < Math.max(tol * 10, Math.abs(con.value) * 1e-3)) hit++;
      }
    }
    if (probe >= 10 && hit / probe > 0.25) { res.trivial = true; return res; }

    if (lay.count === 1) {
      var r0 = dm[0], prevT = r0[0], prevF = f([prevT]);
      if (isFinite(prevF) && Math.abs(prevF) < 1e-9) record([prevT]);
      for (i = 1; i <= N; i++) {
        var t = r0[0] + (r0[1] - r0[0]) * i / N;
        var ft = f([t]);
        if (isFinite(ft) && isFinite(prevF) && prevF !== 0 && (prevF < 0) !== (ft < 0)) {
          var root = bisect(prevT, t, prevF);
          if (root !== null) record([root]);
        } else if (isFinite(ft) && Math.abs(ft) < 1e-9) {
          record([t]);
        }
        prevT = t; prevF = ft;
      }
      return res;
    }
    /* 多参数：粗网格找残差极小值再逐轴细化。
       只用于「有两个独立动点、约束把它们联系起来」的情形，精度够画图。 */
    var per = Math.max(20, Math.round(Math.pow(3000, 1 / lay.count)));
    var grids = [];
    for (i = 0; i < lay.count; i++) {
      var g = [], rr = dm[i];
      for (var j = 0; j <= per; j++) g.push(rr[0] + (rr[1] - rr[0]) * j / per);
      grids.push(g);
    }
    var best = [];
    var cur = [], tv0 = [];
    for (i = 0; i < lay.count; i++) { cur.push(0); tv0.push(grids[i][0]); }
    var guard = 0, tot = Math.pow(per + 1, lay.count);
    while (guard++ < tot) {
      var fv = f(tv0);
      if (isFinite(fv) && Math.abs(fv) < Math.max(tol, Math.abs(con.value) * 1e-3)) best.push(tv0.slice());
      var kk = 0;
      while (kk < lay.count) {
        cur[kk]++;
        if (cur[kk] <= per) { tv0[kk] = grids[kk][cur[kk]]; break; }
        cur[kk] = 0; tv0[kk] = grids[kk][0]; kk++;
      }
      if (kk >= lay.count) break;
    }
    best.forEach(function (tv) {
      for (var round = 0; round < 3; round++) {
        for (var ax = 0; ax < lay.count; ax++) {
          var step = (dm[ax][1] - dm[ax][0]) / per / Math.pow(4, round + 1);
          var lo = Math.max(dm[ax][0], tv[ax] - step * 4), hi = Math.min(dm[ax][1], tv[ax] + step * 4);
          var bestV = Math.abs(f(tv)), bestX = tv[ax];
          for (var q2 = 0; q2 <= 16; q2++) {
            var xx = lo + (hi - lo) * q2 / 16, cand = tv.slice();
            cand[ax] = xx;
            var vv = Math.abs(f(cand));
            if (isFinite(vv) && vv < bestV) { bestV = vv; bestX = xx; }
          }
          tv[ax] = bestX;
        }
      }
      record(tv);
    });
    return res;
  }

  function hasDriver(dsl) {
    return (dsl.points || []).some(function (p) {
      return p.kind === "driver" || p.kind === "dongdian";
    });
  }

  function driverSpan(dsl, p) {
    var ids = null;
    if (Array.isArray(p.on) && p.on.length >= 2) ids = [String(p.on[0]), String(p.on[1])];
    else {
      var onS = String(p.on || "");
      if (onS.length === 2) ids = [onS[0], onS[1]];
      else if (p.from && p.to) ids = [p.from, p.to];
    }
    if (!ids) return null;
    // 端点不一定都是 fixed（也可能由构造确定），用整体求值拿坐标
    var pts = {};
    try { pts = evaluatePoints(dsl, 0); } catch (e) { pts = {}; }
    var a = pts[ids[0]] || findPoint(dsl, ids[0]);
    var b = pts[ids[1]] || findPoint(dsl, ids[1]);
    if (!a || !b) return null;
    return { len: dist(a, b), ids: ids };
  }

  // 每个独立参数各自的取值范围。
  // 关键：默认让参数直接表示「沿线段走过的距离」，滑块 0 → 线段全长，
  // 这样拖到底就是走完全程。只有题目给了速度/联动关系时才按 speed 换算，
  // 否则模型随手写的 speed=2 会把滑块砍掉一半（用户反馈「滑到一半就滑不了了」）。
  function domains(dsl) {
    var lay = paramIndex(dsl), out = [], i;
    for (i = 0; i < lay.count; i++) out.push([0, 0]);
    var useSpeed = dsl._linked === true;
    var caps = [];
    for (i = 0; i < lay.count; i++) caps.push([]);
    lay.drivers.forEach(function (p, i) {
      var idx = lay.index[i];
      var circ = driverCircle(dsl, p, {});
      if (circ) { caps[idx].push(p.degSpan || 359.9); return; }   // 圆上动点：参数是角度 0..360
      var sp = driverSpan(dsl, p);
      if (!sp) { caps[idx].push(1); return; }
      var cap = useSpeed
        ? (sp.len - (p.t0 || 0)) / (Math.abs(p.speed || 1) || 1)   // 有速度关系：参数是时间
        : sp.len;                                                  // 否则：参数就是走过的距离
      if (!isFinite(cap) || cap < 0) cap = 0;
      caps[idx].push(cap);
    });
    // 多个动点共用一个参数时取「最小的那个」，否则快的那点会先冲出线段
    caps.forEach(function (list, idx) {
      if (!list.length) return;
      out[idx][1] = list.length > 1 ? Math.min.apply(null, list) : list[0];
    });
    out.forEach(function (r) { if (!(r[1] > 0)) r[1] = 1; });
    // 显式 domain：单参数题接受 [min,max]；多参数题只在给了 [[..],[..]] 时逐参数覆盖
    if (dsl.domain && typeof dsl.domain.t !== "undefined") {
      var d = dsl.domain.t;
      if (Array.isArray(d) && Array.isArray(d[0])) {
        for (i = 0; i < out.length; i++) if (d[i]) out[i] = [d[i][0], d[i][1]];
      } else if (lay.count === 1) {
        var one = Array.isArray(d) ? d : (d.min !== undefined ? [d.min, d.max] : null);
        if (one) out[0] = [one[0], one[1]];
      }
    }
    return out;
  }

  function domain(dsl) {
    if (!hasDriver(dsl)) return [0, 1];   // 静态题：没有运动可言
    return domains(dsl)[0];
  }

  // 参数信息，供界面生成滑块与说明文字
  function paramInfo(dsl) {
    var lay = paramIndex(dsl), dm = domains(dsl), info = [], i;
    for (i = 0; i < lay.count; i++) {
      info.push({ idx: i, drivers: [], label: "", lo: dm[i][0], hi: dm[i][1] });
    }
    lay.drivers.forEach(function (p, i) {
      var k = lay.index[i];
      info[k].drivers.push(p.id);
      // 题目自己给变量起了名字（设 AE = x、设 BP = t）就用那个名字，
      // 否则退回 x/t；滑块上写「x」比写「t」更贴近题面。
      if (!info[k].name && p.varName) info[k].name = String(p.varName);
      if (driverCircle(dsl, p, {})) {
        // 圆上动点：参数是角度，标签要说清楚
        if (!info[k].label) info[k].label = p.id + " 在圆上";
        info[k].unit = "°";
        return;
      }
      var seg = (p.from && p.to) ? (p.from + p.to)
        : (Array.isArray(p.on) ? p.on.slice(0, 2).join("") : String(p.on || ""));
      if (!info[k].label && seg) info[k].label = p.id + " 在 " + seg + " 上";
    });
    info.forEach(function (o, i) {
      if (!o.label) o.label = "参数 " + (i + 1);
      // 题面没给变量名（没写「设 AE = x」）就不要凭空造一个 t——
      // 造出来会让用户以为题目里真有这个量。此时 name 为空，界面只显示「在哪条线段上」。
      o.hasName = !!o.name;
      o.title = o.name ? (o.name + "　" + o.label) : o.label;
    });
    return { count: lay.count, params: info };
  }

  function findPoint(dsl, id) {
    var p = (dsl.points || []).filter(function (q) { return q.id === id; })[0];
    return p && p.kind === "fixed" ? { x: p.x || 0, y: p.y || 0 } : null;
  }

  // 沿某个参数轴扫描（opts.axis 选轴，opts.fixed 指定其余参数的固定值）
  function sample(dsl, n, opts) {
    n = n || 200;
    if (!hasDriver(dsl)) return [];       // 静态题不扫描，避免编造最值
    opts = opts || {};
    var lay = paramIndex(dsl), dm = domains(dsl);
    var axis = Math.min(Math.max(opts.axis || 0, 0), dm.length - 1);
    var base = [], i;
    for (i = 0; i < lay.count; i++) base.push(dm[i][0]);
    if (opts.fixed) {
      for (i = 0; i < lay.count; i++) if (isFinite(opts.fixed[i])) base[i] = opts.fixed[i];
    }
    var out = [], r = dm[axis];
    for (i = 0; i <= n; i++) {
      var t = r[0] + (r[1] - r[0]) * i / n;
      var tv = base.slice(); tv[axis] = t;
      out.push({ t: t, tv: tv, v: objective(dsl, tv) });
    }
    return out;
  }

  /* 目标量的「取值集合」。
     有一类题答案天生就不止一个：P 在圆上动，∠APB 在优弧上是 60°、
     到了劣弧上就变成 120°。题面并没有给「某量 = 定值」，所以 constraint
     抓不到它 —— 老界面就只报其中一个，用户以为助手算错了。
     这里直接把目标量扫成若干互不相同的取值，再各自配一个代表位置。
     只在「取值离散」的目标上有意义（角度题），连续量会碎成一片，
     所以调用方要自己判断，见 server.js 里的 objectiveUnit。 */
  function distinctValues(dsl, opts) {
    if (!hasDriver(dsl)) return [];
    opts = opts || {};
    var isAng = objectiveUnit(dsl) === "°";
    var tol = isFinite(opts.tol) ? opts.tol : (isAng ? 0.5 : 0);
    var minFrac = isFinite(opts.minFrac) ? opts.minFrac : 0.02;
    var lay = paramIndex(dsl), dm = domains(dsl), i, j;
    if (!lay.count) return [];

    var raws = [];
    var pushAt = function (tv) {
      var pts = evaluatePoints(dsl, tv);
      var ids = Object.keys(pts), a, b;
      // 退化位置不算解：P 走到 A 上时 ∠APB 是 0°，A、B、P 三点没构成角
      for (a = 0; a < ids.length; a++) {
        for (b = a + 1; b < ids.length; b++) {
          if (dist(pts[ids[a]], pts[ids[b]]) < 1e-6) return;
        }
      }
      var v = objective(dsl, tv);
      if (!isFinite(v)) return;
      raws.push({ v: v, tv: tv.slice() });
    };

    if (lay.count === 1) {
      var N = isFinite(opts.n) ? opts.n : 720;
      var r0 = dm[0];
      for (i = 0; i <= N; i++) pushAt([r0[0] + (r0[1] - r0[0]) * i / N]);
    } else {
      var per = Math.max(12, Math.round(Math.pow(3000, 1 / lay.count)));
      var tv0 = [], cur = [], grids = [];
      for (i = 0; i < lay.count; i++) {
        var g = [], r = dm[i];
        for (j = 0; j <= per; j++) g.push(r[0] + (r[1] - r[0]) * j / per);
        grids.push(g); tv0.push(g[0]); cur.push(0);
      }
      var guard = 0, tot = Math.pow(per + 1, lay.count);
      while (guard++ < tot) {
        pushAt(tv0.slice());
        var k = 0;
        while (k < lay.count) {
          cur[k]++;
          if (cur[k] <= per) { tv0[k] = grids[k][cur[k]]; break; }
          cur[k] = 0; tv0[k] = grids[k][0]; k++;
        }
        if (k >= lay.count) break;
      }
    }
    if (!raws.length) return [];

    // 目标量本身是定值（如「∠EAF=45° 时 △CEF 周长恒为 8」）：
    // 各处采样只差浮点噪声，不是多个解，直接给一个代表值。
    var minV = raws[0].v, maxV = raws[0].v;
    raws.forEach(function (o) { if (o.v < minV) minV = o.v; if (o.v > maxV) maxV = o.v; });
    var spanV = maxV - minV;
    if (spanV <= Math.max(1e-3, Math.abs(minV) * 1e-4)) {
      var mid0 = raws[Math.floor(raws.length / 2)];
      return [{ value: mid0.v, tv: mid0.tv, frac: 1 }];
    }

    // 按值排序后聚簇：相邻两点的差超过 tol 就另起一簇
    raws.sort(function (a, b) { return a.v - b.v; });
    var clusters = [], cur2 = null;
    raws.forEach(function (o) {
      if (!cur2 || o.v - cur2.last > tol) {
        cur2 = { items: [o], last: o.v };
        clusters.push(cur2);
      } else {
        cur2.items.push(o); cur2.last = o.v;
      }
    });

    var need = Math.max(2, Math.round(raws.length * minFrac));
    var out = [];
    clusters.forEach(function (c) {
      if (c.items.length < need) return;   // 扫过去的零碎噪声，不是真答案
      var mid = c.items[Math.floor(c.items.length / 2)];
      // 挑这一簇里最靠近簇中值的那一处，位置更有代表性
      var best = c.items[0], bd = Infinity;
      c.items.forEach(function (o) {
        var d = Math.abs(o.v - mid.v);
        if (d < bd) { bd = d; best = o; }
      });
      out.push({ value: best.v, tv: best.tv, frac: c.items.length / raws.length });
    });
    out.sort(function (a, b) { return a.value - b.value; });
    return out;
  }

  function peak(dsl, opts) {
    if (!hasDriver(dsl)) return null;     // 静态题没有最值
    var wantMax = !dsl.objective || dsl.objective.type !== "min";
    var better = function (v, bv) { return bv === null ? true : (wantMax ? v > bv : v < bv); };
    var lay = paramIndex(dsl), dm = domains(dsl), i, j;

    if (lay.count === 1) {
      var arr = sample(dsl, 400);
      if (!arr.length) return null;
      var best = arr[0];
      arr.forEach(function (o) {
        if (wantMax ? o.v > best.v : o.v < best.v) best = o;
      });
      return { t: best.t, tv: best.tv, v: best.v };
    }

    /* 多独立动点：网格粗扫 + 两轮局部加密。
       两个动点各自独立时「只扫一条线」是错的，必须扫参数空间。 */
    var per = Math.max(12, Math.round(Math.pow(22000, 1 / lay.count)));
    var grids = [];
    for (i = 0; i < lay.count; i++) {
      var g = [], r = dm[i];
      for (j = 0; j <= per; j++) g.push(r[0] + (r[1] - r[0]) * j / per);
      grids.push(g);
    }
    var bestV = null, bestTv = null;
    var tv = [], cur = [];
    for (i = 0; i < lay.count; i++) { tv.push(grids[i][0]); cur.push(0); }
    var guard = 0, tot = Math.pow(per + 1, lay.count);
    while (guard++ < tot) {
      var v = objective(dsl, tv);
      if (better(v, bestV)) { bestV = v; bestTv = tv.slice(); }
      var k = 0;
      while (k < lay.count) {
        cur[k]++;
        if (cur[k] <= per) { tv[k] = grids[k][cur[k]]; break; }
        cur[k] = 0; tv[k] = grids[k][0]; k++;
      }
      if (k >= lay.count) break;
    }
    var span = [];
    for (i = 0; i < lay.count; i++) span.push((dm[i][1] - dm[i][0]) / per);
    for (var round = 0; round < 2; round++) {
      var gs = [];
      for (i = 0; i < lay.count; i++) {
        var lo = Math.max(dm[i][0], bestTv[i] - span[i]);
        var hi = Math.min(dm[i][1], bestTv[i] + span[i]);
        var gg = [];
        for (j = 0; j <= 20; j++) gg.push(lo + (hi - lo) * j / 20);
        gs.push(gg);
      }
      var t2 = [], c2 = [];
      for (i = 0; i < lay.count; i++) { t2.push(gs[i][0]); c2.push(0); }
      var gu = 0, tot2 = Math.pow(21, lay.count);
      while (gu++ < tot2) {
        var v2 = objective(dsl, t2);
        if (better(v2, bestV)) { bestV = v2; bestTv = t2.slice(); }
        var k2 = 0;
        while (k2 < lay.count) {
          c2[k2]++;
          if (c2[k2] <= 20) { t2[k2] = gs[k2][c2[k2]]; break; }
          c2[k2] = 0; t2[k2] = gs[k2][0]; k2++;
        }
        if (k2 >= lay.count) break;
      }
      for (i = 0; i < lay.count; i++) span[i] = (gs[i][20] - gs[i][0]) / 20;
    }
    return { t: bestTv[0], tv: bestTv, v: bestV };
  }

  /* ---------- 通用渲染 ---------- */
  function bounds(dsl) {
    var xs = [], ys = [];
    (dsl.points || []).forEach(function (p) {
      if (p.kind === "fixed" || p.kind === "dingdian") { xs.push(p.x || 0); ys.push(p.y || 0); }
    });
    var dm = domains(dsl), lay = paramIndex(dsl), i;
    var tv = [], cur = [], grids = [];
    for (i = 0; i < lay.count; i++) {
      var r = dm[i];
      grids.push([r[0], (r[0] + r[1]) / 2, r[1]]);
      tv.push(grids[i][0]); cur.push(0);
    }
    var guard = 0, tot = Math.pow(3, lay.count);
    while (guard++ < tot) {
      var pts0 = evaluatePoints(dsl, tv.slice());
      Object.keys(pts0).forEach(function (k) { xs.push(pts0[k].x); ys.push(pts0[k].y); });
      var kk = 0;
      while (kk < lay.count) {
        cur[kk]++;
        if (cur[kk] < 3) { tv[kk] = grids[kk][cur[kk]]; break; }
        cur[kk] = 0; tv[kk] = grids[kk][0]; kk++;
      }
      if (kk >= lay.count) break;
    }
    // 圆纳入包围盒
    (dsl.circles || []).forEach(function (c) {
      var pts = evaluatePoints(dsl, 0);
      var o = pts[c.o || c.center], tp = pts[c.through || c.t];
      if (!o) return;
      var R = tp ? dist(o, tp) : (c.r || 1);
      xs.push(o.x - R, o.x + R); ys.push(o.y - R, o.y + R);
    });
    if (!xs.length) { xs = [0, 10]; ys = [0, 10]; }
    var mnx = Math.min.apply(null, xs), mxx = Math.max.apply(null, xs);
    var mny = Math.min.apply(null, ys), mxy = Math.max.apply(null, ys);
    // 边距按图形尺寸的比例取，下限只用来保证标签不被裁。
    // 之前写死 1.5，小图形（边长 2 的正方形）会被这个常数吃掉 75% 的画面。
    var padX = Math.max(0.32, (mxx - mnx) * 0.18), padY = Math.max(0.32, (mxy - mny) * 0.18);
    return { xmin: mnx - padX, xmax: mxx + padX, ymin: mny - padY, ymax: mxy + padY };
  }

  function makeView(canvas, dsl, dpr, opts) {
    opts = opts || {};
    var r = canvas.getBoundingClientRect();
    var b = bounds(dsl);
    // 留边距：点标签画在圆点之外，图紧贴边界时会被裁掉。
    // 只缩小比例、不改 cx/cy，保证与 index.html 的 fitScale 用同一套中心。
    var base = Math.min(r.width / ((b.xmax - b.xmin) || 1), r.height / ((b.ymax - b.ymin) || 1)) / FIT_PAD;
    var zoom = (typeof opts.zoom === "number" && opts.zoom > 0) ? opts.zoom : 1;
    var s = base * zoom;
    var cx = isFinite(opts.cx) ? opts.cx : (b.xmin + b.xmax) / 2;
    var cy = isFinite(opts.cy) ? opts.cy : (b.ymin + b.ymax) / 2;
    var ox = r.width / 2 - cx * s;    // 屏幕 x = ox + x*s
    var oy = r.height / 2 + cy * s;   // 屏幕 y = oy - y*s
    return {
      s: s, ox: ox, oy: oy,
      w: r.width, h: r.height, dpr: dpr, bounds: b, zoom: zoom, cx: cx, cy: cy,
      sx: function (x) { return ox + x * s; },
      sy: function (y) { return oy - y * s; },
      wx: function (px) { return (px - ox) / s; },
      wy: function (py) { return (oy - py) / s; }
    };
  }

  var COL = { fixed: "#121821", driver: "#1f4f75", follower: "#8a5418" };

  /* 浅色 / 深色两套绘图色板：画布背景由 CSS 负责，这里只管线、点、标注。
     深色模式把「黑线」换成浅灰、「白描边」换成深色底描边，保证浅色画布上的
     高对比关系在深色画布上同样成立。 */
  var THEMES = {
    light: {
      grid: "#dee6ef", base: "#121821", aux: "#6c7787", hi: "#1f4f75",
      mark: "#6c7787", parallel: "#1d6455",
      traceF: "rgba(31,79,117,.45)", traceD: "rgba(20,58,88,.8)",
      polyFill: "rgba(31,79,117,.13)", polyStroke: "#1f4f75",
      halo: "#f2f5f9", labelHalo: "rgba(242,245,249,.96)", labelFixed: "#121821",
      col: { fixed: "#121821", driver: "#1f4f75", follower: "#8a5418" }
    },
    dark: {
      grid: "#222a35", base: "#e4eaf2", aux: "#7d8797", hi: "#7db0da",
      mark: "#aab4c2", parallel: "#5cb8a4",
      traceF: "rgba(125,176,218,.42)", traceD: "rgba(162,200,230,.8)",
      polyFill: "rgba(125,176,218,.15)", polyStroke: "#7db0da",
      halo: "#0c1016", labelHalo: "rgba(12,16,22,.94)", labelFixed: "#e4eaf2",
      col: { fixed: "#e4eaf2", driver: "#7db0da", follower: "#dd9a5c" }
    }
  };
  // 视图留白系数：图与画布边缘之间留出约 12% 空间，否则点标签会被裁掉
  var FIT_PAD = 1.12;

  /* 补全必要连线：模型给的 segments 经常漏线（原图上有、它没输出），
     这里从「构造依赖关系」反推必须存在的线段，和模型给的合并去重。
     只连构造里真实存在的点对，不会把无关点乱连成蜘蛛网。 */
  function completeSegments(dsl, goal) {
    if (!dsl) return [];
    var gk = String(goal || dsl.goal || "");
    var out = [], pos = {};
    function key(a, b) { return a < b ? a + "|" + b : b + "|" + a; }
    function add(a, b, style) {
      if (!a || !b || a === b) return;
      if (!ids[a] || !ids[b]) return;
      var k = key(a, b), at = pos[k];
      if (at) {
        if (style === "highlight" && out[at - 1].style !== "highlight") out[at - 1].style = "highlight";
        // 求证结论里出现的线（后面用 base 补进来）要升级成实线：
        // 它是题目要研究的线，不该因为模型先前随口标了 aux 而留成虚线。
        else if (style === "base" && out[at - 1].style === "aux") out[at - 1].style = "base";
        return;
      }
      pos[k] = out.length + 1;
      out.push({ a: a, b: b, style: style || "base" });
    }
    var ids = {};
    (dsl.points || []).forEach(function (p) { if (p && p.id) ids[p.id] = 1; });

    // ① 模型自己给的线 + 各类标注涉及的线 + 多边形边
    //    注意：模型偶尔把第二个端点写成 c（{"a":"B","c":"C"}），或给数组 ["B","C"]，
    //    只认 s.b 会静默丢线——用户反馈的「BC 边没了」有一部分就是这个原因。
    (dsl.segments || []).forEach(function (s) {
      if (!s) return;
      if (Array.isArray(s)) { add(s[0], s[1], s[2] || "base"); return; }
      add(s.a, s.b || s.c || s.end || s[1], s.style || "base");
    });
    ["measures", "equalMarks", "parallels", "perpendiculars"].forEach(function (k) {
      (dsl[k] || []).forEach(function (m) { if (m) add(m.a, m.b, "base"); });
    });
    (dsl.polygons || []).forEach(function (pg) {
      var ps = pg && (pg.points || pg);
      if (!Array.isArray(ps) || ps.length < 2) return;
      for (var i = 0; i < ps.length; i++) add(ps[i], ps[(i + 1) % ps.length], "base");
    });

    // ①-b 动点所在的那条线段必须画出来（如 M 在 BC 上 → 补 BC）。
    //     模型经常只列出它关注的线而漏掉「动点滑动的边」，一旦关掉轨迹虚线，
    //     这条边就整条消失——这是用户反馈「取消轨迹后 BC 边没了」的根因。
    (dsl.points || []).forEach(function (p) {
      if (!p || (p.kind !== "driver" && p.kind !== "dongdian")) return;
      var onS = String(p.on || "");
      if (onS.length === 2 && isId(onS[0]) && isId(onS[1])) { add(onS[0], onS[1], "base"); return; }
      if (onS.length > 2 && onS.indexOf("-") > 0) {
        var pr = onS.split("-");
        if (isId(pr[0]) && isId(pr[1])) { add(pr[0], pr[1], "base"); return; }
      }
      if (isId(p.from) && isId(p.to)) add(p.from, p.to, "base");
    });

    // ② 由 follower 的构造表达式补线
    //    规则：结果点一定落在某条直线/圆上，就连到那条线的「较远端点」——
    //    这样补出来的是原图里那条线的延长段（如 D=AF∩BE → 补 DA、DB），
    //    而不是把每个端点都连一遍变成蜘蛛网。
    var pts0 = evaluatePoints(dsl, 0);
    function far(fromId, a, b) {
      var P = pts0[fromId];
      if (!P) return null;
      var da = pts0[a] ? dist(P, pts0[a]) : -1, db = pts0[b] ? dist(P, pts0[b]) : -1;
      if (da < 0 && db < 0) return null;
      return da >= db ? a : b;
    }
    function isId(s) { return /^[A-Za-z][A-Za-z0-9_]*$/.test(String(s || "")) && ids[String(s)]; }
    (dsl.points || []).forEach(function (p) {
      var def = String((p && p.def) || "");
      if (!def || out.length > 200) return;
      var self = p.id;
      var re = /(lineLine|intersect|circleLineOther|circleLine|circleCircle|tangentPoint|foot|reflect)\s*\(/gi, m;
      while ((m = re.exec(def)) !== null) {
        var start = m.index + m[0].length, depth = 1, i = start;
        for (; i < def.length && depth > 0; i++) {
          if (def[i] === "(") depth++;
          else if (def[i] === ")") depth--;
        }
        if (depth > 0) break;
        var args = splitArgs(def.slice(start, i - 1));
        var fn = m[1].toLowerCase();
        if (fn === "lineline" || fn === "intersect") {
          // 结果点是两条直线的交点：每条直线补一条延长段
          if (isId(args[0]) && isId(args[1])) add(self, far(self, args[0], args[1]), "base");
          if (isId(args[2]) && isId(args[3])) add(self, far(self, args[2], args[3]), "base");
        } else if (fn === "circlelineother" || fn === "circleline") {
          // 结果点在直线 AB 上：补该直线的延长段
          if (isId(args[2]) && isId(args[3])) add(self, far(self, args[2], args[3]), "base");
        } else if (fn === "tangentpoint") {
          // 切点：连到圆外那一点（如 PE、PF）
          if (isId(args[2])) add(self, args[2], "base");
        } else if (fn === "foot" || fn === "reflect") {
          // 垂足 / 对称点：连回出发点（如 PH⊥AB 的 PH）
          if (isId(args[0])) add(self, args[0], "base");
        }
      }
    });

    // ③ 题目要证的结论里出现的线段，必须画出来（否则「求证 CE=CF」图里却没这两条线）
    var goalTxt = String(gk);
    if (goalTxt) {
      var ga = /∠\s*([A-Z])([A-Z])([A-Z])/g, gm;
      while ((gm = ga.exec(goalTxt)) !== null) { add(gm[1], gm[2], "base"); add(gm[2], gm[3], "base"); }
      var gp = /([A-Z])([A-Z])\s*[=＝]\s*([A-Z])([A-Z])/g, gq;
      while ((gq = gp.exec(goalTxt)) !== null) { add(gq[1], gq[2], "base"); add(gq[3], gq[4], "base"); }
    }
    return out;
  }

  /* 给点名挑一个「不压在线上」的位置：从默认的正上方开始，
     按到附近线段/其它点的最短距离打分，挑最空旷的方向。
     配合标签的白色描边，点名就不会被线或相邻点挡住。 */
  function labelOffsetFor(id, q, pts, dsl, v, segs) {
    var cands = [[0,-21],[0,22],[21,0],[-21,0],[16,-16],[-16,-16],[16,16],[-16,16]];
    var px = v.sx(q.x), py = v.sy(q.y);
    function distToSeg(x, y, ax, ay, bx, by) {
      var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      var t = L2 ? clamp(((x - ax) * dx + (y - ay) * dy) / L2, 0, 1) : 0;
      return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
    }
    var best = cands[0], bestScore = -1;
    for (var ci = 0; ci < cands.length; ci++) {
      var off = cands[ci], lx = px + off[0], ly = py + off[1];
      var score = 100;
      for (var si = 0; si < segs.length; si++) {
        var a = pts[segs[si].a], b = pts[segs[si].b];
        if (!a || !b) continue;
        score = Math.min(score, distToSeg(lx, ly, v.sx(a.x), v.sy(a.y), v.sx(b.x), v.sy(b.y)));
      }
      for (var pid in pts) {
        if (pid === id || !pts[pid]) continue;
        score = Math.min(score, Math.hypot(lx - v.sx(pts[pid].x), ly - v.sy(pts[pid].y)));
      }
      // 轻微偏好上方：分数接近时保持默认位置，不来回跳。
      if (ci > 0) score -= 1;
      if (score > bestScore) { bestScore = score; best = off; }
    }
    return best;
  }

  function render(canvas, dsl, t, opts) {
    opts = opts || {};
    var TH = THEMES[opts.theme] || THEMES.light;
    var dpr = window.devicePixelRatio || 1;
    var r = canvas.getBoundingClientRect();
    var pw = Math.max(1, Math.round(r.width * dpr)), ph = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var v = makeView(canvas, dsl, dpr, opts);
    var pts = evaluatePoints(dsl, t);
    var segs = completeSegments(dsl, opts.goal);
    var polys = dsl.polygons || [];

    ctx.clearRect(0, 0, v.w, v.h);

    // 网格 —— 按「当前可见的世界范围」画，缩放/平移后不会出现空白无网格
    var gx3 = v.wx(0), gx4 = v.wx(v.w), gy3 = v.wy(v.h), gy4 = v.wy(0);
    var vxmin = Math.min(gx3, gx4), vxmax = Math.max(gx3, gx4);
    var vymin = Math.min(gy3, gy4), vymax = Math.max(gy3, gy4);
    ctx.save(); ctx.strokeStyle = TH.grid; ctx.lineWidth = 1;
    var step = niceStep(Math.max(vxmax - vxmin, vymax - vymin));
    var gx = Math.ceil(vxmin / step) * step;
    for (var x = gx; x <= vxmax; x += step) { ctx.beginPath(); ctx.moveTo(v.sx(x), v.sy(vymin)); ctx.lineTo(v.sx(x), v.sy(vymax)); ctx.stroke(); }
    var gy = Math.ceil(vymin / step) * step;
    for (var y = gy; y <= vymax; y += step) { ctx.beginPath(); ctx.moveTo(v.sx(vxmin), v.sy(y)); ctx.lineTo(v.sx(vxmax), v.sy(y)); ctx.stroke(); }
    ctx.restore();

    // 圆（⊙O 等）—— 必须在网格之后、线段之前
    (dsl.circles || []).forEach(function (c) {
      var o = pts[c.o || c.center], tp = pts[c.through || c.t];
      if (!o) return;
      var R = tp ? dist(o, tp) : (c.r || 1);
      if (!(R > 1e-9)) return;
      ctx.save();
      ctx.strokeStyle = c.stroke || TH.base;
      ctx.lineWidth = c.width || 2;
      if (c.dash) ctx.setLineDash(c.dash === true ? [6, 5] : c.dash);
      ctx.beginPath();
      ctx.arc(v.sx(o.x), v.sy(o.y), R * v.s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });

    // 轨迹（采样驱动点与从动点）—— 静态题没有轨迹
    if (opts.trace !== false && hasDriver(dsl)) {
      var lay2 = paramIndex(dsl), dm2 = domains(dsl);
      var baseT = toParamVec(dsl, t);
      var axes = [];
      for (var ai = 0; ai < lay2.count; ai++) axes.push(ai);
      (dsl.points || []).forEach(function (p) {
        var isDrv = (p.kind === "driver" || p.kind === "dongdian");
        var isFol = (p.kind === "follower" || p.kind === "congdong");
        if (!isDrv && !isFol) return;
        // 驱动点只沿自己那条参数轴移动；从动点受所有参数影响，按每条轴分别扫
        var myAxes = isDrv ? [(function () { var k = paramIndexOf(dsl, p.id); return k < 0 ? 0 : k; })()] : axes;
        myAxes.forEach(function (axis, aIdx) {
          var r2 = dm2[axis];
          // 轨迹用「点线」([2,4] + 圆头)，和辅助线的「虚线」([7,5]) 明确区分：
          // 题目已有线=实线，构造/辅助线=虚线，动点轨迹=点线，三种一眼可分。
          ctx.save(); ctx.strokeStyle = isFol ? TH.traceF : TH.traceD;
          ctx.lineWidth = 2.5; ctx.setLineDash([2, 5]); ctx.lineCap = "round"; ctx.beginPath();
          var started = false;
          for (var i = 0; i <= 60; i++) {
            var tt = r2[0] + (r2[1] - r2[0]) * i / 60;
            var tv2 = baseT.slice(); tv2[axis] = tt;
            var q = evaluatePoints(dsl, tv2)[p.id];
            if (!q) continue;
            if (!started) { ctx.moveTo(v.sx(q.x), v.sy(q.y)); started = true; }
            else ctx.lineTo(v.sx(q.x), v.sy(q.y));
          }
          ctx.stroke(); ctx.restore();
        });
      });
    }

    // 高亮多边形
    polys.forEach(function (poly) {
      var ps = poly.points || poly;
      if (!ps.every(function (id) { return pts[id]; })) return;
      ctx.beginPath();
      ps.forEach(function (id, i) { i ? ctx.lineTo(v.sx(pts[id].x), v.sy(pts[id].y)) : ctx.moveTo(v.sx(pts[id].x), v.sy(pts[id].y)); });
      if (poly.closed !== false) ctx.closePath();
      ctx.fillStyle = poly.fill || TH.polyFill;
      if (poly.closed !== false) ctx.fill();
      ctx.strokeStyle = poly.stroke || TH.polyStroke; ctx.lineWidth = poly.width || 2.5; ctx.stroke();
    });

    // 线段：题目已有线=深色实线，构造/辅助线=浅灰虚线，求证线=蓝色加粗实线。
    //      （动点轨迹在前面画，用点线 [2,5]，和这里的虚线明确区分。）
    segs.forEach(function (s) {
      var a = pts[s.a], b = pts[s.b];
      if (!a || !b) return;
      var style = s.style || "base";
      ctx.save();
      ctx.lineWidth = style === "highlight" ? 3 : style === "aux" ? 1.6 : 2.4;
      if (style === "highlight") {
        ctx.strokeStyle = TH.hi;                       // 题目要研究/求证的线
        ctx.lineCap = "round";
      } else if (style === "aux") {
        ctx.strokeStyle = TH.aux; ctx.setLineDash([7, 5]); // 辅助构造线
      } else {
        ctx.strokeStyle = TH.base;                       // 题目原有线：清楚的黑实线
      }
      ctx.beginPath(); ctx.moveTo(v.sx(a.x), v.sy(a.y)); ctx.lineTo(v.sx(b.x), v.sy(b.y)); ctx.stroke(); ctx.restore();
    });

    // 直角标记
    (dsl.rightAngles || []).forEach(function (ra) {
      var ids = ra.points || ra;
      if (!ids || ids.length < 3) return;
      // 三元组里哪个是顶点，模型经常写反（[C,A,B] 想表达 ∠ACB，却被读成顶点 A）。
      // 直角标点错了地方比不画更糟，所以三个候选里挑「最接近 90°」的那个当顶点，
      // 偏差超过 5° 就干脆不画——说明这个标记本身就是错的。
      var best = null, bestErr = 1e9;
      [[ids[0], ids[1], ids[2]], [ids[1], ids[2], ids[0]], [ids[2], ids[0], ids[1]]].forEach(function (tri) {
        var p = pts[tri[0]], o = pts[tri[1]], q = pts[tri[2]];
        if (!p || !o || !q) return;
        var v1 = { x: p.x - o.x, y: p.y - o.y }, v2 = { x: q.x - o.x, y: q.y - o.y };
        var l1 = Math.hypot(v1.x, v1.y), l2 = Math.hypot(v2.x, v2.y);
        if (l1 < 1e-9 || l2 < 1e-9) return;
        var deg = Math.acos(clamp((v1.x * v2.x + v1.y * v2.y) / (l1 * l2), -1, 1)) * 180 / Math.PI;
        var err = Math.abs(deg - 90);
        if (err < bestErr) { bestErr = err; best = { p: p, o: o, q: q }; }
      });
      if (!best || bestErr > 5) return;
      var p = best.p, o = best.o, q = best.q;
      var d1 = { x: p.x - o.x, y: p.y - o.y }, d2 = { x: q.x - o.x, y: q.y - o.y };
      var L = Math.hypot(d1.x, d1.y) || 1, M = Math.hypot(d2.x, d2.y) || 1;
      // 直角标用「屏幕像素」定尺寸，不跟缩放走：放大了不该变成个大方块，
      // 缩小了也不该糊成一个点。再按两条边的屏幕长度收一下，免得边很短时标出界。
      var rr = Math.min(11, L * v.s * 0.42, M * v.s * 0.42);
      var u1 = { x: d1.x / L, y: -d1.y / L }, u2 = { x: d2.x / M, y: -d2.y / M };
      ctx.beginPath();
      ctx.moveTo(v.sx(o.x) + u1.x * rr, v.sy(o.y) + u1.y * rr);
      ctx.lineTo(v.sx(o.x) + (u1.x + u2.x) * rr, v.sy(o.y) + (u1.y + u2.y) * rr);
      ctx.lineTo(v.sx(o.x) + u2.x * rr, v.sy(o.y) + u2.y * rr);
      ctx.strokeStyle = TH.mark; ctx.lineWidth = 1.8; ctx.stroke();
    });

    // 等长刻痕
    (dsl.equalMarks || []).forEach(function (em) {
      var a = pts[em.a], b = pts[em.b];
      if (!a || !b) return;
      var mx = (v.sx(a.x) + v.sx(b.x)) / 2, my = (v.sy(a.y) + v.sy(b.y)) / 2;
      var dx = v.sx(b.x) - v.sx(a.x), dy = v.sy(b.y) - v.sy(a.y);
      var L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
      ctx.strokeStyle = TH.mark; ctx.lineWidth = 2;
      for (var i = -1; i <= 1; i += 2) {
        ctx.beginPath();
        ctx.moveTo(mx + nx * 7 + dx / L * i * 4, my + ny * 7 + dy / L * i * 4);
        ctx.lineTo(mx - nx * 7 + dx / L * i * 4, my - ny * 7 + dy / L * i * 4);
        ctx.stroke();
      }
    });

    // 平行标记
    (dsl.parallels || []).forEach(function (pm) {
      var a = pts[pm.a], b = pts[pm.b]; if (!a || !b) return;
      var mx = (v.sx(a.x) + v.sx(b.x)) / 2, my = (v.sy(a.y) + v.sy(b.y)) / 2;
      var dx = v.sx(b.x) - v.sx(a.x), dy = v.sy(b.y) - v.sy(a.y);
      var L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, ux = dx / L, uy = dy / L;
      ctx.save(); ctx.strokeStyle = TH.parallel; ctx.lineWidth = 2;
      for (var k = -1; k <= 1; k += 2) {
        var bx = mx + ux * k * 5, by = my + uy * k * 5;
        ctx.beginPath();
        ctx.moveTo(bx + nx * 7 - ux * 3, by + ny * 7 - uy * 3);
        ctx.lineTo(bx - nx * 7 + ux * 3, by - ny * 7 + uy * 3);
        ctx.stroke();
      }
      ctx.restore();
    });

    // 垂直标记（非直角，用于「作 PH⊥AB」这类）
    (dsl.perpendiculars || []).forEach(function (pd) {
      var a = pts[pd.a], b = pts[pd.b]; if (!a || !b) return;
      var mx = (v.sx(a.x) + v.sx(b.x)) / 2, my = (v.sy(a.y) + v.sy(b.y)) / 2;
      var dx = v.sx(b.x) - v.sx(a.x), dy = v.sy(b.y) - v.sy(a.y);
      var L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
      ctx.save(); ctx.strokeStyle = TH.mark; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(mx + nx * 7, my + ny * 7); ctx.lineTo(mx - nx * 7, my - ny * 7);
      ctx.moveTo(mx + nx * 7 + dx / L * 5, my + ny * 7 + dy / L * 5);
      ctx.lineTo(mx - nx * 7 - dx / L * 5, my - ny * 7 - dy / L * 5);
      ctx.stroke(); ctx.restore();
    });

    // 点 + 标注
    var mvRender = movingIds(dsl);
    (dsl.points || []).forEach(function (p) {
      var q = pts[p.id]; if (!q) return;
      // 由定点构造出来、根本不动的点（如 BC 中点 E）按定点显示，
      // 否则用户会以为「E 明明是定点，为什么标成从动点」。
      var kind = displayKind(dsl, p, mvRender);
      var col = TH.col[kind] || TH.col.fixed;
      var rad = kind === "driver" ? 6.5 : kind === "follower" ? 5.5 : 4.5;
      var px = v.sx(q.x), py = v.sy(q.y);
      // 白描边把点从线段上「抠」出来，不用发光效果
      ctx.beginPath(); ctx.arc(px, py, rad, 0, 6.284);
      ctx.fillStyle = col; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = TH.halo; ctx.stroke();
      if (opts.labels !== false) {
        // 只标字母。点是什么性质靠颜色区分（图例在画布左下角），
        // 不写「（动）」「（从动）」——文字会把图撑乱，而且一眼就该看出来。
        ctx.save();
        ctx.font = "700 18px -apple-system,'Microsoft YaHei',sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        var off = p.labelOffset || labelOffsetFor(p.id, q, pts, dsl, v, segs);
        var lx = px + off[0], ly = py + off[1];
        // 白色描边把字母从穿过的线段/网格里「抠」出来，避免点名被线挡住看不清。
        ctx.lineJoin = "round";
        ctx.strokeStyle = TH.labelHalo; ctx.lineWidth = 5;
        ctx.strokeText(p.id, lx, ly);
        ctx.fillStyle = kind === "fixed" ? TH.labelFixed : col;
        ctx.fillText(p.id, lx, ly);
        ctx.restore();
      }
    });

    // 边长/量标注：默认不画在图上——数值已经在右侧面板里，
    // 画在图上会和点标签、刻痕挤在一起。需要时才传 opts.measures = true。
    if (opts.measures) {
      (dsl.measures || []).forEach(function (m) {
        var a = pts[m.a], b = pts[m.b]; if (!a || !b) return;
        var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        var val = dist(a, b).toFixed(2);
        ctx.save(); ctx.font = "11px -apple-system,'Microsoft YaHei',sans-serif";
        ctx.fillStyle = TH.aux; ctx.textAlign = "center";
        ctx.fillText((m.prefix || "") + val, v.sx(mx), v.sy(my) + (m.dy || -12)); ctx.restore();
      });
    }

    return { view: v, points: pts, objective: objective(dsl, t), dom: domain(dsl) };
  }

  function niceStep(span) {
    var raw = span / 8, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var n = raw / mag;
    return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
  }

  /* ---------- 精确值还原（借鉴 edulab：答案与图形同源、尽量给精确形式） ----------
     引擎算出来是浮点（2.2360679…），数学题的标准答案却是 √5、3/2 这种精确式。
     这里把有限小数反解成常见精确式（整数 / 分数 / a√b / (a/b)√c），只做匹配不做伪造：
     匹不上就退回原小数。答案和图形都由同一份 DSL 算出，天然同源。 */
  function _gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { var t = a % b; a = b; b = t; } return a || 1; }
  function exactValue(v) {
    if (!isFinite(v)) return "";
    var sign = v < 0 ? "-" : "", x = Math.abs(v);
    if (x < 1e-9) return "0";
    var tol = 1e-6 * Math.max(1, x);
    function nearInt(z) { return Math.abs(z - Math.round(z)) <= tol; }
    if (nearInt(x)) return sign + String(Math.round(x));
    var best = "", bestErr = Infinity;
    var q, p, g, e, b, r, num, g2, pp, qq, val;
    for (q = 2; q <= 16; q++) {
      p = Math.round(x * q); if (p <= 0) continue;
      e = Math.abs(x - p / q);
      if (e <= tol && e < bestErr) { g = _gcd(p, q); bestErr = e; best = (p / g) + "/" + (q / g); }
    }
    for (b = 2; b <= 30; b++) {
      r = x / Math.sqrt(b);
      if (nearInt(r) && r >= 1) {
        e = Math.abs(x - Math.round(r) * Math.sqrt(b));
        if (e <= tol && e < bestErr) { bestErr = e; best = (Math.round(r) === 1 ? "" : String(Math.round(r))) + "√" + b; }
      }
      for (q = 2; q <= 8; q++) {
        num = Math.round(r * q); if (num <= 0) continue;
        g2 = _gcd(num, q); pp = num / g2; qq = q / g2;
        val = (pp / qq) * Math.sqrt(b);
        e = Math.abs(x - val);
        if (e <= tol && e < bestErr) {
          bestErr = e;
          best = (pp === 1 ? "" : String(pp)) + "√" + b + (qq === 1 ? "" : "/" + qq);
        }
      }
    }
    if (best) return sign + best;
    // 根式/分数都没匹配上：若只是数值扫描误差导致离整数很近（如角度 59.999272），
    // 收敛成整数；否则保留 6 位小数。避免把 60° 显示成 59.999272 这种难看的串。
    if (Math.abs(x - Math.round(x)) <= Math.max(1e-3, x * 1e-3)) return sign + String(Math.round(x));
    return sign + String(Math.round(x * 1e6) / 1e6);
  }

  /* ---------- 形式化自检（借鉴 TrustGeoGen：可信度不靠模型自评，靠回代验算） ----------
     把求得的解代回 DSL：所有点能否求出、有没有点重合、约束残差是否为 0、目标量是否有限。
     全过才算「已验算」，否则给出存疑原因。不篡改答案，只标注可信度。 */
  function verifySolution(dsl, tv) {
    var checks = [];
    if (!dsl || !Array.isArray(dsl.points)) return { ok: false, confidence: 0, checks: checks };
    var pts = null;
    try { pts = evaluatePoints(dsl, tv || 0); } catch (e) { pts = null; }
    var resolved = !!pts && dsl.points.every(function (p) {
      return pts[p.id] && isFinite(pts[p.id].x) && isFinite(pts[p.id].y);
    });
    checks.push({ name: "所有点可求", ok: resolved });
    if (pts) {
      var ids = dsl.points.map(function (p) { return p.id; }), overlap = "";
      for (var i = 0; i < ids.length && !overlap; i++) {
        for (var j = i + 1; j < ids.length; j++) {
          var a = pts[ids[i]], bb = pts[ids[j]];
          if (a && bb && dist(a, bb) < 1e-6) { overlap = ids[i] + "=" + ids[j]; break; }
        }
      }
      checks.push({ name: "点不重合", ok: !overlap, detail: overlap || "" });
    } else {
      checks.push({ name: "点不重合", ok: false, detail: "点求不出来" });
    }
    var con = constraintOf(dsl);
    if (con) {
      var val = NaN;
      try { val = con.fn(pts || {}); } catch (e) {}
      var resid = isFinite(val) ? Math.abs(val - con.value) : Infinity;
      checks.push({
        name: "约束回代", ok: resid <= Math.max(1e-4, Math.abs(con.value) * 1e-4),
        detail: (isFinite(val) ? val.toFixed(4) : "无法求值") + " ≈ " + con.value
      });
    }
    if (dsl.objective && dsl.objective.expr) {
      var ov = NaN;
      try { ov = objective(dsl, tv || 0); } catch (e) {}
      checks.push({ name: "目标量可算", ok: isFinite(ov) });
    }
    var pass = checks.filter(function (c) { return c.ok; }).length;
    return {
      ok: checks.length > 0 && pass === checks.length,
      confidence: checks.length ? pass / checks.length : 0,
      checks: checks
    };
  }

  /* ---------- 紧凑拓扑视图（借鉴 VertexLang：顶点 + 连线 + 圆半径的骨架） ----------
     把一份 DSL 压成拓扑骨架，用于「这道题识别成了什么结构」的紧凑展示与调试，
     不参与求值，纯只读。 */
  function topology(dsl) {
    if (!dsl) return { vertices: [], edges: [], circles: [], signature: "" };
    var vertices = (dsl.points || []).map(function (p) { return p.id + ":" + (p.kind || "fixed"); });
    // segments 两种写法都要认：["A","B"] 与 {"a":"A","b":"B"}（引擎其他地方也两种兼容）
    var edges = (dsl.segments || []).map(function (s) {
      if (Array.isArray(s)) return String(s[0] || "") + "-" + String(s[1] || "");
      return String(s.a || "") + "-" + String(s.b || "");
    });
    var circles = (dsl.circles || []).map(function (c) {
      return String(c.o || c.center || "?") + "→" + String(c.through || c.t || c.r || "?");
    });
    return {
      vertices: vertices, edges: edges, circles: circles,
      signature: vertices.join(",") + "|" + edges.join(",") + "|" + circles.join(",")
    };
  }

  global.Geo = {
    evaluatePoints: evaluatePoints, objective: objective, objectiveUnit: objectiveUnit,
    domain: domain,
    sample: sample, peak: peak, render: render, bounds: bounds, dist: dist,
    clamp: clamp, COL: COL, hasDriver: hasDriver, evalFollower: evalFollower,
    themeColors: function (name) { return THEMES[name] || THEMES.light; },
    lineLine: lineLine, circleLine: circleLine, circleCircle: circleCircle,
    circleLineOther: circleLineOther, tangentPoint: tangentPoint, diagnose: diagnose,
    completeSegments: completeSegments, movingIds: movingIds, displayKind: displayKind,
    driverCircle: driverCircle,
    paramIndex: paramIndex, paramIndexOf: paramIndexOf, paramInfo: paramInfo,
    domains: domains, toParamVec: toParamVec,
    checkExpr: checkExpr, auditNumbers: auditNumbers,
    variants: variants, branchSlots: branchSlots, setBranch: setBranch,
    solveConstraint: solveConstraint,
    distinctValues: distinctValues, constraintOf: constraintOf,
    exactValue: exactValue, verifySolution: verifySolution, topology: topology
  };
})(window);
