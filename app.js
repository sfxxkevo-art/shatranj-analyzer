(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var TAGS = {
    brilliant: { l: 'بريليانت', c: 't-brilliant' },
    best: { l: 'أفضل', c: 't-best' },
    excellent: { l: 'ممتازة', c: 't-excellent' },
    good: { l: 'جيدة', c: 't-good' },
    inaccuracy: { l: 'دقة ناقصة', c: 't-inaccuracy' },
    mistake: { l: 'خطأ', c: 't-mistake' },
    blunder: { l: 'خطأ فادح', c: 't-blunder' }
  };
  // compact mark drawn on the destination square of the reviewed move
  var MVMARK = {
    brilliant: ['!!', 'br'], best: ['\u2605', 'best'], excellent: ['\u2713', 'ex'],
    good: ['\u2022', 'good'], inaccuracy: ['?!', 'inacc'], mistake: ['?', 'mist'], blunder: ['??', 'blund']
  };
  var DEPTH = 14, PLAY_DEPTH = 12, MULTI = 4;
  var PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  var FILES = 'abcdefgh';
  var GLYPH = { wk: '\u2654', wq: '\u2655', wr: '\u2656', wb: '\u2657', wn: '\u2658', wp: '\u2659',
                bk: '\u265A', bq: '\u265B', br: '\u265C', bb: '\u265D', bn: '\u265E', bp: '\u265F' };

  // ---------- tabs ----------
  function setTab(name) {
    [['play', $('tab-play')], ['pgn', $('tab-pgn')], ['cc', $('tab-cc')]].forEach(function (p) {
      p[1].classList.toggle('on', p[0] === name);
      $('pane-' + p[0]).classList.toggle('hide', p[0] !== name);
    });
  }
  $('tab-play').onclick = function () { setTab('play'); };
  $('tab-pgn').onclick = function () { setTab('pgn'); };
  $('tab-cc').onclick = function () { setTab('cc'); };

  // ---------- engine ----------
  var worker = null, onLine = null;
  function engine() {
    if (worker) return worker;
    worker = new Worker('1-sf19.js');
    worker.onmessage = function (e) {
      var line = typeof e.data === 'string' ? e.data : (e.data && e.data.data) || '';
      if (onLine) onLine(line);
    };
    worker.postMessage('uci');
    worker.postMessage('setoption name Contempt value 0');
    worker.postMessage('isready');
    return worker;
  }
  function evalPos(fen, depth, multi) {
    return new Promise(function (resolve) {
      var w = engine(), cp = 0, mate = null, best = null, done = false, lines = {};
      var timer = setTimeout(function () { finish(); }, 30000);
      function finish() {
        if (done) return; done = true; onLine = null; clearTimeout(timer);
        var arr = [];
        for (var k in lines) if (lines.hasOwnProperty(k)) arr.push(lines[k]);
        resolve({ cp: cp, mate: mate, best: best, lines: arr });
      }
      onLine = function (line) {
        if (line.indexOf('info') === 0 && line.indexOf(' score ') > 0) {
          var mp = /multipv (\d+)/.exec(line);
          var idx = mp ? parseInt(mp[1], 10) : 1;
          var sc = /score (cp|mate) (-?\d+)/.exec(line);
          if (!sc) return;
          var pv = / pv (\S+)/.exec(line);
          var val = parseInt(sc[2], 10);
          if (idx === 1) {
            if (sc[1] === 'cp') { cp = val; mate = null; } else { mate = val; cp = 0; }
          }
          lines[idx] = { idx: idx, cp: sc[1] === 'cp' ? val : null, mate: sc[1] === 'mate' ? val : null, move: pv ? pv[1] : null };
        } else if (line.indexOf('bestmove') === 0) {
          best = line.split(' ')[1];
          finish();
        }
      };
      w.postMessage('setoption name MultiPV value ' + (multi || 1));
      w.postMessage('position fen ' + fen);
      w.postMessage('go depth ' + depth);
    });
  }
  // one engine, one job at a time: play mode and PGN analysis share a queue
  var chain = Promise.resolve();
  function evalQ(fen, depth, multi) {
    var p = chain.then(function () { return evalPos(fen, depth, multi); });
    chain = p.then(function () { }, function () { });
    return p;
  }

  // ---------- shared eval helpers ----------
  function scoreCp(e) {
    if (!e) return 0;
    if (e.mate !== null && e.mate !== undefined) return e.mate > 0 ? 1500 - e.mate * 10 : -1500 - e.mate * 10;
    return e.cp || 0;
  }
  function matCount(fen) {
    var board = fen.split(' ')[0], w = 0, b = 0;
    for (var i = 0; i < board.length; i++) {
      var ch = board[i], l = ch.toLowerCase();
      if (!PVAL.hasOwnProperty(l)) continue;
      if (ch === l) b += PVAL[l]; else w += PVAL[l];
    }
    return { w: w, b: b };
  }
  function pieceValue(fen, uci) {
    var rows = fen.split(' ')[0].split('/');
    var file = uci.charCodeAt(0) - 97, rank = parseInt(uci[1], 10);
    var row = rows[8 - rank] || '', count = 0;
    for (var i = 0; i < row.length; i++) {
      var ch = row[i];
      if (ch >= '1' && ch <= '8') { count += parseInt(ch, 10); continue; }
      if (count === file) return PVAL[ch.toLowerCase()] || 0;
      count++;
    }
    return 0;
  }
  function winPct(cp) { return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1); }
  function accFromLoss(wb, wa) {
    var a = 103.1668 * Math.exp(-0.04354 * (wb - wa)) - 3.1669;
    return Math.max(0, Math.min(100, a));
  }
  function sanOf(fen, uci) {
    if (!uci || uci.length < 4) return '';
    try {
      var c = new Chess(fen);
      var m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
      return m ? m.san : '';
    } catch (e) { return ''; }
  }

  function lineScore(L) {
    if (!L) return 0;
    if (L.mate !== null && L.mate !== undefined) return L.mate > 0 ? 1500 - L.mate * 10 : -1500 - L.mate * 10;
    return L.cp || 0;
  }
  function lineFor(e, uci) {
    if (!e || !e.lines || !uci) return null;
    for (var i = 0; i < e.lines.length; i++) {
      var L = e.lines[i];
      if (L.move && L.move.slice(0, 4) === uci.slice(0, 4)) return L;
    }
    return null;
  }
  function bestLine(e) {
    if (!e || !e.lines) return null;
    for (var i = 0; i < e.lines.length; i++) if (e.lines[i].idx === 1) return e.lines[i];
    return null;
  }

  // single-move classifier: used by the board and by the PGN analysis
  function classifyMove(prevFen, newFen, uci, eBefore, eAfter, white) {
    var cpBefore, cpAfter, loss;
    var played = lineFor(eBefore, uci), bl = bestLine(eBefore);
    if (played && bl) {
      cpBefore = lineScore(bl);
      cpAfter = lineScore(played);
      loss = Math.max(0, cpBefore - cpAfter);
    } else {
      cpBefore = scoreCp(eBefore);
      cpAfter = -scoreCp(eAfter);
      loss = Math.max(0, Math.min(2000, cpBefore - cpAfter));
    }
    var best = eBefore && eBefore.best;
    var tag;
    if (loss < 2) tag = 'best';
    else if (loss < 15) tag = 'excellent';
    else if (loss < 60) tag = 'good';
    else if (loss < 120) tag = 'inaccuracy';
    else if (loss < 300) tag = 'mistake';
    else tag = 'blunder';
    if (best && uci === best && loss < 60) tag = 'best';

    // brilliant = sound material sacrifice that is the only good move
    // forced mate (in <= 6) exempts the "already winning" ceiling: a queen sac that mates is brilliant
    var blMate = (bl && bl.mate !== null && bl.mate !== undefined) ? bl.mate : null;
    var forcedMate = (blMate !== null && blMate > 0 && blMate <= 6);
    if ((uci === best || loss <= 10) && cpAfter >= -80 && (cpBefore <= 700 || forcedMate)) {
      var m0 = matCount(prevFen);
      var matBefore = white ? m0.w : m0.b, oppBefore = white ? m0.b : m0.w;
      var reply = eAfter && eAfter.best, sacrificed = 0, recoverable = false, gap = 0;
      if (reply && reply.length >= 4) {
        try {
          var cc = new Chess(newFen);
          var mv = cc.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: reply[4] || 'q' });
          if (mv) {
            var m2 = matCount(cc.fen());
            // net material change for the mover: a bishop taking a rook is not a sacrifice
            sacrificed = (matBefore - (white ? m2.w : m2.b)) - (oppBefore - (white ? m2.b : m2.w));
            if ((cc.turn() === 'w') === white) {
              var opts = cc.moves({ verbose: true });
              for (var k = 0; k < opts.length; k++) {
                if (opts[k].to === mv.to && opts[k].flags.indexOf('c') >= 0) { recoverable = true; break; }
              }
            }
          }
        } catch (err) { }
      }
      var L1 = null, L2 = null;
      var eLines = (eBefore && eBefore.lines) ? eBefore.lines : [];
      for (var li = 0; li < eLines.length; li++) {
        if (eLines[li].idx === 1) L1 = eLines[li];
        if (eLines[li].idx === 2) L2 = eLines[li];
      }
      if (L1 && L2) gap = lineScore(L1) - lineScore(L2);
      // NOTE: matCount/PVAL are in pawns (queen = 9), so the sacrifice threshold is 1.5 pawns, not 150
      if (sacrificed >= 1.5 && !recoverable && gap >= 100) tag = 'brilliant';
    }
    return { tag: tag, loss: Math.round(loss), cpBefore: cpBefore, cpAfter: cpAfter };
  }

  function classify(fens, ucis, evals) {
    var rows = [];
    for (var i = 0; i < ucis.length; i++) {
      var white = (i % 2 === 0);
      var r = classifyMove(fens[i], fens[i + 1], ucis[i], evals[i], evals[i + 1], white);
      rows.push({ ply: i + 1, uci: ucis[i], tag: r.tag, loss: r.loss, cpBefore: r.cpBefore, cpAfter: r.cpAfter, white: white });
    }
    return rows;
  }
  function accuracy(rows, white) {
    var sel = rows.filter(function (r) { return r.white === white; });
    if (!sel.length) return 0;
    var sum = 0;
    sel.forEach(function (r) { sum += accFromLoss(winPct(r.cpBefore), winPct(r.cpAfter)); });
    return sum / sel.length;
  }

  // ---------- PGN / chess.com analysis ----------
  var jpN = 0;
  function jsonp(url) {
    return new Promise(function (resolve, reject) {
      var name = '__jp' + (++jpN) + Date.now().toString(36);
      var sc = document.createElement('script');
      var done = false;
      window[name] = function (data) { done = true; resolve(data); try { delete window[name]; sc.remove(); } catch (e) { } };
      sc.onerror = function () { if (!done) { try { delete window[name]; sc.remove(); } catch (e) { } reject(new Error('network')); } };
      sc.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'callback=' + name;
      document.head.appendChild(sc);
      setTimeout(function () { if (!done) { try { delete window[name]; sc.remove(); } catch (e) { } reject(new Error('timeout')); } }, 15000);
    });
  }

  $('btn-fetch').onclick = function () {
    var u = $('user').value.trim().toLowerCase();
    if (!u) { $('cc-msg').textContent = 'اكتب اسم المستخدم أول.'; return; }
    $('btn-fetch').disabled = true;
    $('cc-msg').textContent = 'عم نجيب المباريات…';
    $('games').innerHTML = '';
    jsonp('https://api.chess.com/pub/player/' + encodeURIComponent(u) + '/games/archives')
      .then(function (j) {
        var months = (j && j.archives) || [];
        if (!months.length) throw new Error('empty');
        return jsonp(months[months.length - 1]);
      })
      .then(function (j) {
        var games = ((j && j.games) || []).slice(-14).reverse();
        if (!games.length) { $('cc-msg').textContent = 'ما في مباريات بهذا الشهر. جرّب اسم تاني.'; return; }
        $('cc-msg').textContent = 'آخر ' + games.length + ' مباراة — اضغط على وحدة لتحليلها:';
        games.forEach(function (g) {
          var me = (g.white.username || '').toLowerCase() === u ? g.white : g.black;
          var op = me === g.white ? g.black : g.white;
          var res = me.result === 'win' ? 'فوز' : (me.result === 'draw' ? 'تعادل' : 'خسارة');
          var d = new Date((g.end_time || 0) * 1000);
          var el = document.createElement('div');
          el.className = 'g';
          el.innerHTML = '<div><div class="who" dir="ltr">' + esc(me.username) + ' ضد ' + esc(op.username) + '</div>' +
            '<div class="meta">' + esc(g.time_class) + ' · ' + d.toLocaleDateString('ar-EG') + '</div></div>' +
            '<div class="res">' + res + '</div>';
          el.onclick = function () { start(g.pgn || ''); };
          $('games').appendChild(el);
        });
      })
      .catch(function () {
        $('cc-msg').textContent = 'ما قدرنا نجيب المباريات. تأكد من اسم المستخدم، أو الصق الـPGN بالتبويب التاني.';
      })
      .then(function () { $('btn-fetch').disabled = false; });
  };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  $('btn-pgn').onclick = function () {
    var t = $('pgn').value.trim();
    if (!t) { $('pgn-msg').textContent = 'الصق نص المباراة أول.'; return; }
    start(t);
  };
  $('btn-stop').onclick = function () { cancelled = true; $('prog-txt').textContent = 'عم نوقف…'; };

  var running = false, lastEvals = [], cancelled = false;
  function start(pgn) {
    if (running) return;
    var c = new Chess();
    try { if (!c.load_pgn(pgn)) throw new Error('bad'); }
    catch (e) { alert('ما قدرنا نقرأ المباراة. تأكد إنه نص PGN كامل.'); return; }
    var moves = c.history({ verbose: true });
    if (!moves.length) { alert('المباراة فاضية.'); return; }
    var replay = new Chess(), fens = [replay.fen()], ucis = [];
    moves.forEach(function (m) {
      replay.move({ from: m.from, to: m.to, promotion: m.promotion });
      fens.push(replay.fen());
      ucis.push(m.from + m.to + (m.promotion || ''));
    });
    var h = c.header();
    running = true; cancelled = false;
    $('res').classList.add('hide');
    $('prog').classList.remove('hide');
    $('bar-in').style.width = '0%';
    $('prog-txt').textContent = 'عم نحلّل… 0/' + fens.length;
    var evals = [], i = 0;
    function step() {
      if (cancelled || i >= fens.length) return done();
      evalQ(fens[i], DEPTH, MULTI).then(function (ev) {
        evals.push(ev); i++;
        $('bar-in').style.width = Math.round((i / fens.length) * 100) + '%';
        $('prog-txt').textContent = 'عم نحلّل… ' + i + '/' + fens.length;
        setTimeout(step, 0);
      });
    }
    function done() {
      running = false;
      $('prog').classList.add('hide');
      if (evals.length < 2) return;
      var rf = fens.slice(0, evals.length), ru = ucis.slice(0, evals.length - 1);
      var rows = classify(rf, ru, evals);
      render(h, rows, evals, moves, rf, ru);
    }
    step();
  }

  function render(h, rows, evals, moves, fens, ucis) {
    $('res').classList.remove('hide');
    $('name-w').textContent = h.White || 'الأبيض';
    $('name-b').textContent = h.Black || 'الأسود';
    $('acc-w').textContent = accuracy(rows, true).toFixed(1);
    $('acc-b').textContent = accuracy(rows, false).toFixed(1);
    var counts = {};
    rows.forEach(function (r) { counts[r.tag] = (counts[r.tag] || 0) + 1; });
    var sum = '';
    ['brilliant', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'].forEach(function (t) {
      if (!counts[t]) return;
      sum += '<span class="chip ' + TAGS[t].c + '">' + TAGS[t].l + ': ' + counts[t] + '</span>';
    });
    $('summary').innerHTML = sum;
    var box = $('moves');
    box.innerHTML = '';
    for (var i = 0; i < rows.length; i += 2) {
      var row = document.createElement('div');
      row.className = 'mrow';
      row.innerHTML = '<div class="no">' + (Math.floor(i / 2) + 1) + '.</div>' + mvCell(rows[i], moves[i]) + mvCell(rows[i + 1], moves[i + 1]);
      box.appendChild(row);
    }
    drawGraph(evals);
    rev.fens = fens; rev.ucis = ucis; rev.rows = rows; rev.evals = evals; rev.moves = moves;
    revGo(0);
  }
  function mvCell(r, m) {
    if (!r) return '<div class="mv"></div>';
    var t = TAGS[r.tag];
    return '<div class="mv" data-ply="' + r.ply + '"><span class="san" dir="ltr">' + esc(m ? m.san : r.uci) + '</span>' +
      '<span class="badge ' + t.c + '">' + t.l + '</span></div>';
  }

  function drawGraph(evals) {
    lastEvals = evals;
    var cv = $('eval'), dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || 320, hh = 180;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    var g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    var pts = [];
    for (var i = 0; i < evals.length; i++) {
      var cp = scoreCp(evals[i]);
      if (i % 2 === 1) cp = -cp;
      pts.push(Math.max(-800, Math.min(800, cp)));
    }
    if (pts.length < 2) return;
    var mid = hh / 2, sc = (hh / 2 - 8) / 800;
    g.fillStyle = 'rgba(255,255,255,.06)';
    g.fillRect(0, mid - 1, w, 2);
    function y(v) { return mid - v * sc; }
    function x(k) { return (k / (pts.length - 1)) * (w - 2) + 1; }
    g.beginPath();
    g.moveTo(x(0), y(pts[0]));
    for (var k = 1; k < pts.length; k++) g.lineTo(x(k), y(pts[k]));
    g.lineTo(x(pts.length - 1), mid); g.lineTo(x(0), mid); g.closePath();
    g.fillStyle = 'rgba(79,140,255,.18)';
    g.fill();
    g.beginPath();
    g.moveTo(x(0), y(pts[0]));
    for (var k2 = 1; k2 < pts.length; k2++) g.lineTo(x(k2), y(pts[k2]));
    g.strokeStyle = '#8fb6ff'; g.lineWidth = 2; g.stroke();
  }
  window.addEventListener('resize', function () { if (lastEvals.length > 1) drawGraph(lastEvals); });

  // ---------- game review (PGN analysis board) ----------
  var rev = { fens: [], ucis: [], rows: [], evals: [], moves: [], idx: 0 };

  function revGo(i) {
    if (!rev.fens || !rev.fens.length) return;
    rev.idx = Math.max(0, Math.min(rev.fens.length - 1, i));
    var fen = rev.fens[rev.idx], game;
    try { game = new Chess(fen); } catch (e) { return; }
    var board = $('rboard');
    board.innerHTML = '';
    var last = rev.idx > 0 ? rev.ucis[rev.idx - 1] : null;
    var rowNow = rev.idx > 0 ? rev.rows[rev.idx - 1] : null;
    var toSq = (last && last.length >= 4) ? last.slice(2, 4) : null;
    var destEl = null;
    for (var rank = 8; rank >= 1; rank--) {
      for (var fi = 0; fi < 8; fi++) {
        var sq = FILES[fi] + rank;
        var d = document.createElement('div');
        d.className = 'sq ' + ((fi + rank) % 2 === 1 ? 'dark' : 'light');
        var p = game.get(sq);
        if (p) {
          var sp = document.createElement('span');
          sp.className = 'pc ' + p.color + p.type;
          d.appendChild(sp);
        }
        if (last && (sq === last.slice(0, 2) || sq === last.slice(2, 4))) d.classList.add('last');
        if (toSq && sq === toSq) destEl = d;
        board.appendChild(d);
      }
    }
    if (destEl && rowNow && MVMARK[rowNow.tag]) {
      var mk = MVMARK[rowNow.tag];
      var mb = document.createElement('span');
      mb.className = 'mvb ' + mk[1];
      mb.textContent = mk[0];
      destEl.appendChild(mb);
    }
    var ev = rev.evals[rev.idx];
    if (ev && ev.best && ev.best.length >= 4) drawArrow($('rarrow'), ev.best.slice(0, 2), ev.best.slice(2, 4), false);
    else drawArrow($('rarrow'), null, null, false);

    var cp = ev ? scoreCp(ev) : 0;
    var whiteCp = (rev.idx % 2 === 0) ? cp : -cp;
    if (ev && ev.mate !== null && ev.mate !== undefined) {
      var wm = (rev.idx % 2 === 0) ? ev.mate : -ev.mate;
      $('reval').textContent = 'M' + Math.abs(wm);
    } else {
      $('reval').textContent = (whiteCp > 0 ? '+' : '') + (whiteCp / 100).toFixed(1);
    }

    var tipEl = $('rtip');
    tipEl.className = 'tip';
    if (rev.idx === 0) {
      $('rmove').textContent = 'بداية المباراة';
      tipEl.textContent = 'اضغط «التالية» لتمشي نقلة نقلة. السهم بيبيّن أفضل نقلة بهالموقف.';
    } else {
      var row = rev.rows[rev.idx - 1];
      var mv = rev.moves[rev.idx - 1];
      var san = mv ? mv.san : row.uci;
      var no = Math.floor((rev.idx - 1) / 2) + 1;
      $('rmove').textContent = 'نقلة ' + no + (row.white ? ' — الأبيض' : ' — الأسود') + ': ' + san;
      var t = TAGS[row.tag];
      var txt;
      switch (row.tag) {
        case 'brilliant': txt = 'تضحية صح، وضلّيت باللعب.'; tipEl.className = 'tip good'; break;
        case 'best': txt = 'اختيار المحرك بالضبط.'; tipEl.className = 'tip good'; break;
        case 'excellent': txt = 'قريبة جداً من الأفضل.'; tipEl.className = 'tip good'; break;
        case 'good': txt = 'نقلة معقولة.'; break;
        case 'inaccuracy': txt = 'خسّرت حوالي ' + row.loss + ' سنتيبون.'; break;
        case 'mistake': txt = 'خسّرت حوالي ' + row.loss + ' سنتيبون.'; tipEl.className = 'tip bad'; break;
        default: txt = 'خسّرت حوالي ' + row.loss + ' سنتيبون.'; tipEl.className = 'tip bad';
      }
      var prevEv = rev.evals[rev.idx - 1];
      var bSan = prevEv ? sanOf(rev.fens[rev.idx - 1], prevEv.best) : '';
      if (row.loss >= 60 && bSan && bSan !== san) txt += ' الأفضل كان ' + bSan + '.';
      tipEl.innerHTML = '<span class="badge ' + t.c + '">' + t.l + '</span> ' + esc(txt);
    }
  }

  $('r-first').onclick = function () { revGo(0); };
  $('r-prev').onclick = function () { revGo(rev.idx - 1); };
  $('r-next').onclick = function () { revGo(rev.idx + 1); };
  $('r-last').onclick = function () { revGo(rev.fens.length - 1); };
  $('moves').addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('.mv[data-ply]') : null;
    if (!t) return;
    revGo(parseInt(t.getAttribute('data-ply'), 10));
    $('rboard').scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  // ---------- play mode ----------
  var pg = new Chess();
  var sel = null, targets = null, flip = false, playRows = [], curEval = null;
  var arrowOn = false, lastMove = null, playBusy = true;

  function renderBoard() {
    var board = $('board');
    board.innerHTML = '';
    var ranks = flip ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
    var files = flip ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
    ranks.forEach(function (rank) {
      files.forEach(function (fi) {
        var sq = FILES[fi] + rank;
        var d = document.createElement('div');
        d.className = 'sq ' + ((fi + rank) % 2 === 1 ? 'dark' : 'light');
        d.setAttribute('data-sq', sq);
        var p = pg.get(sq);
        if (p) {
          var s = document.createElement('span');
          s.className = 'pc ' + p.color + p.type;
          d.appendChild(s);
        }
        if (lastMove && (sq === lastMove.from || sq === lastMove.to)) d.classList.add('last');
        if (sel === sq) d.classList.add('sel');
        if (targets && targets.indexOf(sq) >= 0) {
          d.classList.add('tgt');
          if (pg.get(sq)) d.classList.add('cap');
        }
        board.appendChild(d);
      });
    });
    renderArrow();
  }

  function xyOf(sq, isFlip) {
    var fi = FILES.indexOf(sq[0]), rank = parseInt(sq[1], 10);
    var col = isFlip ? 7 - fi : fi;
    var row = isFlip ? rank - 1 : 8 - rank;
    return { x: col + 0.5, y: row + 0.5 };
  }
  function drawArrow(svg, from, to, isFlip) {
    var ns = 'http://www.w3.org/2000/svg';
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!from || !to) return;
    var a = xyOf(from, isFlip), b = xyOf(to, isFlip);
    var ang = Math.atan2(b.y - a.y, b.x - a.x);
    var L = 0.34, W = 0.16;
    var bx = b.x - Math.cos(ang) * L, by = b.y - Math.sin(ang) * L;
    var ln = document.createElementNS(ns, 'line');
    ln.setAttribute('x1', a.x); ln.setAttribute('y1', a.y);
    ln.setAttribute('x2', bx); ln.setAttribute('y2', by);
    ln.setAttribute('stroke', '#f2c14e'); ln.setAttribute('stroke-width', '0.13');
    ln.setAttribute('stroke-linecap', 'round');
    svg.appendChild(ln);
    var px = Math.sin(ang) * W, py = -Math.cos(ang) * W;
    var poly = document.createElementNS(ns, 'polygon');
    poly.setAttribute('points', [b.x, b.y, bx + px, by + py, bx - px, by - py].join(' '));
    poly.setAttribute('fill', '#f2c14e');
    svg.appendChild(poly);
  }
  function renderArrow() {
    var svg = $('arrow');
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!arrowOn || !curEval || !curEval.best || curEval.best.length < 4) return;
    drawArrow(svg, curEval.best.slice(0, 2), curEval.best.slice(2, 4), flip);
  }

  function evalNum() {
    if (!curEval) return '…';
    if (curEval.mate !== null && curEval.mate !== undefined) {
      var m = curEval.mate;
      var wm = pg.turn() === 'w' ? m : -m;
      return 'M' + Math.abs(wm);
    }
    var cp = scoreCp(curEval);
    var white = pg.turn() === 'w' ? cp : -cp;
    return (white > 0 ? '+' : '') + (white / 100).toFixed(1);
  }

  function pcell(r) {
    if (!r) return '<div class="mv"></div>';
    var b = r.tag ? '<span class="badge ' + TAGS[r.tag].c + '">' + TAGS[r.tag].l + '</span>' : '';
    return '<div class="mv"><span class="san" dir="ltr">' + esc(r.san) + '</span>' + b + '</div>';
  }

  function renderPlay() {
    var turnTxt = pg.turn() === 'w' ? 'دور الأبيض' : 'دور الأسود';
    if (pg.in_checkmate()) turnTxt = 'كش مات — خلصت';
    else if (pg.in_draw()) turnTxt = 'تعادل';
    else if (pg.in_check()) turnTxt += ' — كش';
    $('turn').textContent = turnTxt;
    $('evalnum').textContent = evalNum();
    var wRows = playRows.filter(function (r) { return r.white && r.tag; });
    var bRows = playRows.filter(function (r) { return !r.white && r.tag; });
    var html = '';
    if (wRows.length) html += '<span class="chip">دقة الأبيض: ' + accuracy(wRows, true).toFixed(1) + '</span>';
    if (bRows.length) html += '<span class="chip">دقة الأسود: ' + accuracy(bRows, false).toFixed(1) + '</span>';
    $('pacc').innerHTML = html;
    var box = $('playlog');
    box.innerHTML = '';
    for (var i = 0; i < playRows.length; i += 2) {
      var row = document.createElement('div');
      row.className = 'mrow';
      row.innerHTML = '<div class="no">' + (i / 2 + 1) + '.</div>' + pcell(playRows[i]) + pcell(playRows[i + 1]);
      box.appendChild(row);
    }
    box.scrollTop = box.scrollHeight;
  }

  function evalCurrent() {
    playBusy = true;
    $('evalnum').textContent = '…';
    return evalQ(pg.fen(), PLAY_DEPTH, MULTI).then(function (e) {
      curEval = e; playBusy = false; renderPlay();
    });
  }

  function showTip(prevFen, row, eBefore) {
    var el = $('tip');
    el.className = 'tip';
    var bestSan = sanOf(prevFen, eBefore && eBefore.best);
    var txt;
    switch (row.tag) {
      case 'brilliant': txt = 'بريليانت! تضحية صح. '; el.className = 'tip good'; break;
      case 'best': txt = 'أفضل نقلة ممكنة.'; el.className = 'tip good'; break;
      case 'excellent': txt = 'نقلة ممتازة.'; el.className = 'tip good'; break;
      case 'good': txt = 'نقلة جيدة.'; break;
      case 'inaccuracy': txt = 'دقة ناقصة: خسّرت حوالي ' + row.loss + ' سنتيبون.'; break;
      case 'mistake': txt = 'خطأ: خسّرت حوالي ' + row.loss + ' سنتيبون.'; el.className = 'tip bad'; break;
      default: txt = 'خطأ فادح: خسّرت حوالي ' + row.loss + ' سنتيبون.'; el.className = 'tip bad';
    }
    if (row.loss >= 60 && bestSan && bestSan !== row.san) txt += ' الأفضل كان ' + bestSan + '.';
    else if (row.tag === 'brilliant') txt += 'كمّل هيك.';
    el.textContent = txt;
  }

  function doMove(from, to) {
    var prevFen = pg.fen();
    var white = pg.turn() === 'w';
    var mv;
    try { mv = pg.move({ from: from, to: to, promotion: 'q' }); } catch (e) { mv = null; }
    if (!mv) { sel = null; targets = null; renderBoard(); return; }
    sel = null; targets = null; arrowOn = false;
    lastMove = { from: from, to: to };
    var row = { san: mv.san, white: white, tag: null, loss: 0, from: from, to: to };
    playRows.push(row);
    renderBoard(); renderPlay();
    var eBefore = curEval;
    var newFen = pg.fen();
    var uci = from + to + (mv.promotion || '');
    playBusy = true;
    $('tip').textContent = 'عم نحسب التقييم…';
    evalQ(newFen, PLAY_DEPTH, MULTI).then(function (eAfter) {
      var r = classifyMove(prevFen, newFen, uci, eBefore || { cp: 0, mate: null, best: null }, eAfter, white);
      row.tag = r.tag; row.loss = r.loss; row.cpBefore = r.cpBefore; row.cpAfter = r.cpAfter;
      curEval = eAfter;
      playBusy = false;
      renderPlay();
      if (eBefore) showTip(prevFen, row, eBefore);
      else $('tip').textContent = 'التقييم كان لسا عم يجهز، النقلة ما انصنّفت.';
    });
  }

  $('board').addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('.sq') : null;
    if (!t) return;
    var sq = t.getAttribute('data-sq');
    if (playBusy) { $('tip').textContent = 'استنى ثانية، عم نحسب.'; return; }
    if (sel) {
      if (targets && targets.indexOf(sq) >= 0) { doMove(sel, sq); return; }
      if (sq === sel) { sel = null; targets = null; renderBoard(); return; }
    }
    var p = pg.get(sq);
    if (p && p.color === pg.turn()) {
      sel = sq;
      targets = pg.moves({ square: sq, verbose: true }).map(function (m) { return m.to; });
    } else {
      sel = null; targets = null;
    }
    renderBoard();
  });

  $('btn-hint').onclick = function () {
    if (!curEval) return;
    arrowOn = !arrowOn;
    renderArrow();
    if (arrowOn) {
      var s = sanOf(pg.fen(), curEval.best);
      if (s) $('tip').textContent = 'أفضل نقلة هلق: ' + s;
    }
  };
  $('btn-undo').onclick = function () {
    if (playBusy) return;
    var m = pg.undo();
    if (!m) return;
    playRows.pop();
    lastMove = playRows.length ? { from: playRows[playRows.length - 1].from, to: playRows[playRows.length - 1].to } : null;
    sel = null; targets = null; arrowOn = false;
    $('tip').textContent = 'رجعت نقلة.';
    renderBoard(); renderPlay();
    evalCurrent();
  };
  $('btn-flip').onclick = function () { flip = !flip; renderBoard(); };
  $('btn-new').onclick = function () {
    if (playBusy) return;
    pg = new Chess();
    playRows = []; sel = null; targets = null; arrowOn = false; lastMove = null; curEval = null;
    $('tip').textContent = 'لعبة جديدة. دور الأبيض.';
    renderBoard(); renderPlay();
    evalCurrent();
  };

  renderBoard();
  renderPlay();
  evalCurrent();
})();
