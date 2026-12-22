(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  // storage that never throws (private mode, WebView quirks)
  var LS = (function () {
    try { localStorage.setItem('_t', '1'); localStorage.removeItem('_t'); return localStorage; }
    catch (e) { return { getItem: function () { return null; }, setItem: function () { }, removeItem: function () { } }; }
  })();
  function lsGet(k, d) { var v = LS.getItem(k); return v === null || v === undefined ? d : v; }
  function lsSet(k, v) { try { LS.setItem(k, v); } catch (e) { } }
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
  var DEPTH = 9, DEEP_DEPTH = 12, FAST_DEPTH = 6, PLAY_DEPTH = 9, MULTI = 2;
  var deepDepth = DEEP_DEPTH;
  var PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  var FILES = 'abcdefgh';
  var GLYPH = { wk: '\u2654', wq: '\u2655', wr: '\u2656', wb: '\u2657', wn: '\u2658', wp: '\u2659',
                bk: '\u265A', bq: '\u265B', br: '\u265C', bb: '\u265D', bn: '\u265E', bp: '\u265F' };

  // ---------- tabs ----------
  var TABS = ['analysis', 'play', 'style', 'saved', 'settings'];
  function setTab(name) {
    TABS.forEach(function (t) {
      var b = $('tab-' + t), pane = $('pane-' + t);
      if (b) b.classList.toggle('on', t === name);
      if (pane) pane.classList.toggle('hide', t !== name);
    });
    if (name === 'saved') renderSaved();
    if (name === 'style') renderStyle();
    try { window.scrollTo(0, 0); } catch (e) { }
  }
  TABS.forEach(function (t) {
    var b = $('tab-' + t);
    if (b) b.onclick = function () { setTab(t); };
  });

  // ---------- engine ----------
  var worker = null;
  function makeEngine(hash) {
    var w = new Worker('1-sf19.js');
    w.postMessage('uci');
    w.postMessage('setoption name Contempt value 0');
    w.postMessage('setoption name Hash value ' + (hash || 32));
    try {
      var cores = navigator.hardwareConcurrency || 1;
      if (cores > 1) w.postMessage('setoption name Threads value ' + Math.min(2, cores));
    } catch (e) { }
    w.postMessage('isready');
    return w;
  }
  function engine() {
    if (worker) return worker;
    worker = makeEngine();
    return worker;
  }
  var deepWorker = null;
  function engine2() {
    if (deepWorker) return deepWorker;
    deepWorker = makeEngine(32);
    return deepWorker;
  }
  function engine2Free() {
    if (!deepWorker) return;
    try { deepWorker.postMessage('quit'); } catch (e) { }
    try { deepWorker.terminate(); } catch (e) { }
    deepWorker = null;
  }
  function evalPos(fen, depth, multi, wkr) {
    return new Promise(function (resolve) {
      var w = wkr || engine(), cp = 0, mate = null, best = null, done = false, lines = {};
      var timer = setTimeout(function () { finish(); }, 20000);
      function finish() {
        if (done) return; done = true; clearTimeout(timer);
        w.onmessage = null;
        var arr = [];
        for (var k in lines) if (lines.hasOwnProperty(k)) arr.push(lines[k]);
        resolve({ cp: cp, mate: mate, best: best, lines: arr });
      }
      w.onmessage = function (e) {
        var line = typeof e.data === 'string' ? e.data : (e.data && e.data.data) || '';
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
      w.postMessage('setoption name UCI_LimitStrength value false');
      w.postMessage('setoption name Skill Level value 20');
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
  // deep pass runs on its own worker so it never queues behind the board
  function evalDeep(fen, depth, multi) {
    return evalPos(fen, depth, multi, engine2());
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
  function phaseAccuracy(rows) {
    var op = [], mid = [], end = [];
    rows.forEach(function (r) {
      if (!r || !r.tag) return;
      var ply = r.ply || 1;
      var v = accFromLoss(winPct(r.cpBefore), winPct(r.cpAfter));
      if (ply <= 20) op.push(v);
      else if (ply <= 60) mid.push(v);
      else end.push(v);
    });
    function avg(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; }
    return { op: avg(op), mid: avg(mid), end: avg(end) };
  }

  function accuracy(rows, white) {
    var sel = rows.filter(function (r) { return r.white === white; });
    if (!sel.length) return 0;
    var sum = 0;
    sel.forEach(function (r) { sum += accFromLoss(winPct(r.cpBefore), winPct(r.cpAfter)); });
    return sum / sel.length;
  }

  var OPENINGS = [
    ['e4 e5 Nf3 Nc6 Bb5', 'روي لوبيز (الإسبانية)'],
    ['e4 e5 Nf3 Nc6 Bc4', 'الإيطالية'],
    ['e4 e5 Nf3 Nc6 d4', 'سكوتش'],
    ['e4 e5 Nf3 Nf6', 'الدفاع الروسي (بيتروف)'],
    ['e4 e5 Nf3 d6', 'الفيلادورفي'],
    ['e4 e5 f4', 'غامبيت الملك'],
    ['e4 e5 Nc3', 'فيينا'],
    ['e4 e5', 'اللعبة المفتوحة'],
    ['e4 c5 Nf3 d6 d4', 'الصقلية — متغيّر الافتتاح'],
    ['e4 c5 Nf3 Nc6', 'الصقلية — ناجدورف القديم'],
    ['e4 c5 Nc3', 'الصقلية المغلقة'],
    ['e4 c5', 'الدفاع الصقلي'],
    ['e4 e6 d4 d5', 'الدفاع الفرنسي'],
    ['e4 c6', 'الدفاع الكارو-كان'],
    ['e4 d5', 'الاسكندنافي'],
    ['e4 d6', 'الدفاع بيرتز'],
    ['e4 Nf6', 'الأليخين'],
    ['e4 g6', 'الدفاع الحديث'],
    ['e4', 'افتتاحية الملك'],
    ['d4 d5 c4 e6', 'غامبيت الملكة المرفوض'],
    ['d4 d5 c4 c6', 'السلاڤ'],
    ['d4 d5 c4 dxc4', 'غامبيت الملكة المقبول'],
    ['d4 d5 c4', 'غامبيت الملكة'],
    ['d4 Nf6 c4 g6', 'الهندي الملكي'],
    ['d4 Nf6 c4 e6 Nc3 Bb4', 'النيمز-الهندي'],
    ['d4 Nf6 c4 e6', 'الهندي'],
    ['d4 Nf6', 'الهندي'],
    ['d4 f5', 'الهولندي'],
    ['d4 d5', 'لعبة مغلقة'],
    ['d4', 'افتتاحية الملكة'],
    ['c4', 'الإنجليزية'],
    ['Nf3', 'ريتي'],
    ['g3', 'الهجوم الملكي الهندي'],
    ['b3', 'لارسن'],
    ['f4', 'بيرد']
  ];
  function openingName(moves) {
    var seq = moves.map(function (m) { return String(m.san).replace(/[+#]/g, ''); });
    var best = '', bestLen = 0;
    for (var i = 0; i < OPENINGS.length; i++) {
      var o = OPENINGS[i][0].split(' ');
      if (o.length > seq.length || o.length <= bestLen) continue;
      var ok = true;
      for (var k = 0; k < o.length; k++) if (seq[k] !== o[k]) { ok = false; break; }
      if (ok) { best = OPENINGS[i][1]; bestLen = o.length; }
    }
    return best;
  }

  function reportText() {
    var h = rev.header || {};
    var w = $('acc-w').textContent, b = $('acc-b').textContent;
    var counts = {};
    rev.rows.forEach(function (r) { counts[r.tag] = (counts[r.tag] || 0) + 1; });
    var t = 'تقرير chess.RA analysis\n';
    if (h.White || h.Black) t += (h.White || 'الأبيض') + ' ضد ' + (h.Black || 'الأسود') + '\n';
    var op = openingName(rev.moves || []);
    if (op) t += 'الافتتاحية: ' + op + '\n';
    t += 'دقة الأبيض: ' + w + '% — دقة الأسود: ' + b + '%\n';
    ['brilliant', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'].forEach(function (k) {
      if (counts[k]) t += TAGS[k].l + ': ' + counts[k] + '  ';
    });
    t += '\n';
    var bad = rev.rows.filter(function (r) { return r.tag === 'blunder' || r.tag === 'mistake'; })
      .sort(function (a, b2) { return b2.loss - a.loss; }).slice(0, 4);
    if (bad.length) {
      t += 'أهم اللحظات:\n';
      bad.forEach(function (r) {
        var mv = rev.moves[r.ply - 1], no = Math.floor((r.ply - 1) / 2) + 1;
        t += '  ' + no + (r.white ? '.' : '...') + ' ' + (mv ? mv.san : r.uci) + ' — ' + TAGS[r.tag].l + '\n';
      });
    }
    return t;
  }

  function buildReport() {
    var box = $('report');
    if (!box) return;
    var bad = rev.rows.filter(function (r) { return r.tag === 'blunder' || r.tag === 'mistake'; })
      .sort(function (a, b2) { return b2.loss - a.loss; }).slice(0, 4);
    if (!bad.length) { box.innerHTML = ''; return; }
    var html = '<h2 class="h2">أهم اللحظات</h2><div class="moments">';
    bad.forEach(function (r) {
      var mv = rev.moves[r.ply - 1], no = Math.floor((r.ply - 1) / 2) + 1;
      html += '<button class="moment" data-ply="' + r.ply + '">' +
        '<span class="msan" dir="ltr">' + no + (r.white ? '.' : '...') + ' ' + esc(mv ? mv.san : r.uci) + '</span>' +
        '<span class="badge ' + TAGS[r.tag].c + '">' + TAGS[r.tag].l + '</span>' +
        '<span class="mloss">-' + (r.loss / 100).toFixed(1) + '</span></button>';
    });
    box.innerHTML = html + '</div>';
  }

  // ---------- PGN analysis ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  $('btn-pgn').onclick = function () {
    var t = $('pgn').value.trim();
    if (!t) { $('pgn-msg').textContent = 'الصق نص المباراة أول.'; return; }
    start(t);
  };
  $('btn-stop').onclick = function () { cancelled = true; $('prog-txt').textContent = 'عم نوقف…'; };

  var running = false, lastEvals = [], cancelled = false;
  var MINI_HEADER = '[Event "?"]\n[Site "?"]\n[Date "????.??.??"]\n[Round "?"]\n[White "?"]\n[Black "?"]\n[Result "*"]\n\n';
  // PGN paste is the only input now, so accept bare move lists and headerless text too
  function parsePgn(text) {
    var c = new Chess();
    try { if (c.load_pgn(text)) return c; } catch (e) { }
    var body = String(text)
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/;[^\n]*/g, ' ')
      .replace(/\$\d+/g, ' ')
      .replace(/\d+\.(\.\.)?/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!body) return null;
    var m = /(1-0|0-1|1\/2-1\/2|\*)\s*$/.exec(body);
    var res = m ? m[1] : '*';
    var movesOnly = m ? body.slice(0, m.index).trim() : body;
    var tries = [movesOnly + ' ' + res, movesOnly + ' *'];
    for (var i = 0; i < tries.length; i++) {
      var c2 = new Chess();
      try { if (c2.load_pgn(MINI_HEADER + tries[i])) return c2; } catch (e2) { }
    }
    return null;
  }

  var wakeLock = null;
  function keepAwake(on) {
    try {
      if (on && navigator.wakeLock && !wakeLock) {
        navigator.wakeLock.request('screen').then(function (w) {
          wakeLock = w;
          w.addEventListener('release', function () { wakeLock = null; });
        }).catch(function () { });
      } else if (!on && wakeLock) {
        wakeLock.release().catch(function () { });
        wakeLock = null;
      }
    } catch (e) { }
  }

  function start(pgn) {
    if (running) return;
    var c = parsePgn(pgn);
    if (!c) { alert('ما قدرنا نقرأ المباراة. الصق نقلات بصيغة مثل: 1. e4 e5 2. Nf3 Nc6'); return; }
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
    keepAwake(true);
    $('res').classList.add('hide');
    $('prog').classList.remove('hide');
    $('bar-in').style.width = '0%';
    $('prog-txt').textContent = 'عم نحمّل المحرك…';
    var evals = [], rows = [], t0 = Date.now();
    $('res').classList.remove('hide');
    $('moves').innerHTML = '';
    $('summary').innerHTML = '';
    $('acc-w').textContent = '—';
    $('acc-b').textContent = '—';
    $('name-w').textContent = h.White || 'الأبيض';
    $('name-b').textContent = h.Black || 'الأسود';
    rev.fens = fens; rev.ucis = ucis; rev.rows = rows; rev.evals = evals; rev.moves = moves; rev.header = h;

    function paint() {
      $('name-w').textContent = h.White || 'الأبيض';
      $('name-b').textContent = h.Black || 'الأسود';
      $('acc-w').textContent = rows.length ? accuracy(rows, true).toFixed(1) : '—';
      $('acc-b').textContent = rows.length ? accuracy(rows, false).toFixed(1) : '—';
      var counts = {};
      rows.forEach(function (r) { counts[r.tag] = (counts[r.tag] || 0) + 1; });
      var sum = '';
      ['brilliant', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'].forEach(function (t) {
        if (!counts[t]) return;
        sum += '<span class="chip ' + TAGS[t].c + '">' + TAGS[t].l + ': ' + counts[t] + '</span>';
      });
      $('summary').innerHTML = sum;
      if ($('phases')) {
        var ph = phaseAccuracy(rows);
        var parts = [];
        if (ph.op !== null) parts.push('<span class="chip">افتتاحية ' + Math.round(ph.op) + '</span>');
        if (ph.mid !== null) parts.push('<span class="chip">وسط ' + Math.round(ph.mid) + '</span>');
        if (ph.end !== null) parts.push('<span class="chip">نهاية ' + Math.round(ph.end) + '</span>');
        $('phases').innerHTML = parts.join('');
      }
      var box = $('moves');
      box.innerHTML = '';
      for (var k = 0; k < rows.length; k += 2) {
        var row = document.createElement('div');
        row.className = 'mrow';
        row.innerHTML = '<div class="no">' + (k / 2 + 1) + '.</div>' + mvCell(rows[k], moves[k]) + mvCell(rows[k + 1], moves[k + 1]);
        box.appendChild(row);
      }
      drawGraph(evals);
    }
    paintFn = paint;

    function setProg(done) {
      $('bar-in').style.width = Math.round((done / fens.length) * 100) + '%';
      $('prog-txt').textContent = 'عم نحلّل… ' + done + '/' + fens.length + ' · ' + Math.round((Date.now() - t0) / 1000) + 'ث';
    }

    // one sequential pass over every position of the game
    function runPass(depth, multi, prov, onDone) {
      var i = 0;
      (function step() {
        if (cancelled) { finish(); return; }
        if (i >= fens.length) { onDone(); return; }
        var idx = i;
        evalQ(fens[idx], depth, multi).then(function (ev) {
          evals[idx] = ev;
          if (idx >= 1 && evals[idx - 1]) {
            var k = idx - 1;
            var r = classifyMove(fens[k], fens[k + 1], ucis[k], evals[k], ev, (k % 2 === 0));
            var row = rows[k] || { ply: k + 1, uci: ucis[k], white: (k % 2 === 0) };
            row.tag = r.tag; row.loss = r.loss; row.cpBefore = r.cpBefore; row.cpAfter = r.cpAfter;
            row.prov = prov; row.deep = false;
            rows[k] = row;
          }
          i = idx + 1;
          setProg(i);
          if (!prov) { try { revGo(idx); } catch (e) { } }
          if (rows.length && (prov || i % 2 === 0 || i === fens.length)) paint();
          setTimeout(step, 0);
        }, function () { i = idx + 1; setTimeout(step, 0); });
      })();
    }

    function finish() {
      running = false;
      keepAwake(false);
      $('prog').classList.add('hide');
      if (evals.length < 2) return;
      paint();
      rev.fens = fens; rev.ucis = ucis; rev.rows = rows; rev.evals = evals; rev.moves = moves; rev.header = h;
      $('ropen').textContent = openingName(moves) || '';
      $('ropen').classList.toggle('hide', !openingName(moves));
      buildReport();
      revGo(0);
      // adapt the deep pass to how slow this device is
      var per = (Date.now() - t0) / Math.max(1, fens.length * 2);
      deepDepth = per < 120 ? 12 : (per < 400 ? 11 : 10);
      sweep();
    }

    // pass A: cheap scan so every move shows a rating fast, pass B: the real one
    runPass(FAST_DEPTH, 1, true, function () {
      runPass(DEPTH, MULTI, false, finish);
    });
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
      '<span class="badge ' + t.c + (r.prov ? ' prov' : '') + '">' + t.l + '</span></div>';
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
  $('eval').addEventListener('click', function (e) {
    if (!rev.evals || rev.evals.length < 2) return;
    var r = this.getBoundingClientRect();
    var w = this.clientWidth || r.width;
    var k = Math.round(((e.clientX - r.left - 1) / Math.max(1, w - 2)) * (rev.evals.length - 1));
    revGo(Math.max(0, Math.min(rev.evals.length - 1, k)));
    var rb = $('rboard');
    if (rb && rb.scrollIntoView) rb.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  // ---------- game review (PGN analysis board) ----------
  var rev = { fens: [], ucis: [], rows: [], evals: [], moves: [], idx: 0 };

  var paintFn = null, sweepIdx = 0, sweeping = false, priorityIdx = 0, sweepTotal = 0;

  function updateSweepUI() {
    var el = $('sweep');
    if (!el) return;
    var doneN = 0;
    for (var i = 0; i < rev.rows.length; i++) if (rev.rows[i].deep) doneN++;
    sweepTotal = rev.rows.length;
    if (doneN >= sweepTotal) {
      el.className = 'sweep done';
      el.textContent = 'التقرير كامل — كل النقلات محسوبة بعمق ' + deepDepth;
    } else {
      el.className = 'sweep';
      el.textContent = 'عم نعمّق النقلات… ' + doneN + '/' + sweepTotal + ' (الشارات الباهتة لسا تقريبية)';
    }
  }

  function repaintAll() {
    try { if (paintFn) paintFn(); buildReport(); } catch (e) { }
    updateSweepUI();
    if (rev.idx >= 0 && rev.fens && rev.fens.length) revGo(rev.idx);
  }

  function deepen(idx) {
    if (!idx || idx <= 0) return;
    var row = rev.rows[idx - 1];
    if (!row || row.deep) return;
    priorityIdx = idx;
  }

  function sweep() {
    if (sweeping) return;
    sweeping = true;
    sweepIdx = 0;
    priorityIdx = 0;
    step();
    function step() {
      if (!rev.fens || sweepIdx >= rev.fens.length) {
        for (var j = 0; j < rev.rows.length; j++) {
          var rw = rev.rows[j];
          if (rw.deep || !rev.evals[j] || !rev.evals[j + 1]) continue;
          var rr = classifyMove(rev.fens[j], rev.fens[j + 1], rev.ucis[j], rev.evals[j], rev.evals[j + 1], rw.white);
          rw.tag = rr.tag; rw.loss = rr.loss; rw.deep = true;
        }
        sweeping = false;
        repaintAll();
        engine2Free();
        return;
      }
      var i = sweepIdx;
      if (priorityIdx > 0 && !(rev.rows[priorityIdx - 1] || {}).deep) i = priorityIdx - 1;
      evalDeep(rev.fens[i], deepDepth, MULTI).then(function (ev) {
        rev.evals[i] = ev;
        if (i >= 1) {
          var k = i - 1, row = rev.rows[k];
          if (row) {
            var r = classifyMove(rev.fens[k], rev.fens[k + 1], rev.ucis[k], rev.evals[k], ev, row.white);
            row.tag = r.tag; row.loss = r.loss; row.deep = true;
          }
        }
        if (i === priorityIdx - 1) priorityIdx = 0;
        if (i === sweepIdx) sweepIdx++;
        updateSweepUI();
        if (i % 2 === 0 || i === priorityIdx - 1) repaintAll();
        setTimeout(step, 0);
      }).catch(function () { sweeping = false; });
    }
  }

  function revGo(i) {
    if (!rev.fens || !rev.fens.length) return;
    rev.idx = Math.max(0, Math.min(rev.fens.length - 1, i));
    var fen = rev.fens[rev.idx], game;
    try { game = new Chess(fen); } catch (e) { return; }
    var board = $('rboard');
    board.innerHTML = '';
    vg = new Chess(fen); vSel = null; vTargets = null;
    var last = rev.idx > 0 ? rev.ucis[rev.idx - 1] : null;
    var rowNow = rev.idx > 0 ? rev.rows[rev.idx - 1] : null;
    var toSq = (last && last.length >= 4) ? last.slice(2, 4) : null;
    var destEl = null;
    for (var rank = 8; rank >= 1; rank--) {
      for (var fi = 0; fi < 8; fi++) {
        var sq = FILES[fi] + rank;
        var d = document.createElement('div');
        d.className = 'sq ' + ((fi + rank) % 2 === 1 ? 'dark' : 'light');
        d.setAttribute('data-sq', sq);
        var p = game.get(sq);
        if (p) {
          var sp = document.createElement('span');
          sp.className = 'pc ' + p.color + p.type;
          d.appendChild(sp);
        }
        if (last && (sq === last.slice(0, 2) || sq === last.slice(2, 4))) d.classList.add('last');
        if (vSel === sq) d.classList.add('sel');
        if (vTargets && vTargets.indexOf(sq) >= 0) { d.classList.add('tgt'); if (game.get(sq)) d.classList.add('cap'); }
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

    deepen(rev.idx);
    var tipEl = $('rtip');
    tipEl.className = 'tip';
    if (rev.idx === 0) {
      $('rmove').textContent = 'بداية المباراة';
      tipEl.textContent = 'اضغط «التالية» لتمشي نقلة نقلة. السهم بيبيّن أفضل نقلة بهالموقف.';
    } else {
      var row = rev.rows[rev.idx - 1] || { tag: 'good', loss: 0, white: (rev.idx % 2 === 1), uci: '' };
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

  if ($('report')) {
    $('report').addEventListener('click', function (ev) {
      var t = ev.target.closest ? ev.target.closest('.moment[data-ply]') : null;
      if (!t) return;
      revGo(parseInt(t.getAttribute('data-ply'), 10));
      $('rboard').scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }
  if ($('btn-copy')) {
    $('btn-copy').onclick = function () {
      var txt = reportText();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { $('btn-copy').textContent = 'اننسخ ✓'; },
          function () { $('btn-copy').textContent = 'ما انسخ'; });
      } else { $('btn-copy').textContent = 'ما انسخ'; }
      setTimeout(function () { $('btn-copy').textContent = 'نسخ التقرير'; }, 2200);
    };
  }
  if ($('btn-share')) {
    $('btn-share').onclick = function () {
      var txt = reportText();
      if (navigator.share) navigator.share({ title: 'chess.RA analysis', text: txt }).catch(function () { });
      else if ($('btn-copy')) $('btn-copy').click();
    };
  }
  document.addEventListener('keydown', function (ev) {
    if (!rev.fens || !rev.fens.length) return;
    if (ev.key === 'ArrowLeft') { revGo(rev.idx - 1); ev.preventDefault(); }
    if (ev.key === 'ArrowRight') { revGo(rev.idx + 1); ev.preventDefault(); }
    if (ev.key === 'Home') { revGo(0); ev.preventDefault(); }
    if (ev.key === 'End') { revGo(rev.fens.length - 1); ev.preventDefault(); }
  });

  // ---------- play mode ----------
  var pg = new Chess();
  var sel = null, targets = null, flip = false, playRows = [], curEval = null;
  var arrowOn = lsGet('chessra.hint', '1') === '1';   // "أفضل نقلة" — on by default, choice is saved
  var lastMove = null, playBusy = true;
  var animOn = lsGet('chessra.anim', '1') === '1';
  var soundOn = lsGet('chessra.sound', '1') === '1';
  var vsEngine = lsGet('chessra.mode', 'friend') === 'engine';
  var vsStyle = lsGet('chessra.mode', 'friend') === 'style';
  var arrowOffBot = lsGet('chessra.arrowoff', '0') === '1';
  var engLevel = parseInt(lsGet('chessra.level', '4'), 10) || 4;
  var userSide = lsGet('chessra.side', 'w') === 'b' ? 'b' : 'w';
  var engW = null, engThinking = false;
  var LEVELS = [[800, 'مبتدئ'], [1000, 'ضعيف'], [1200, 'متوسط-'], [1400, 'متوسط'],
                [1600, 'قوي-'], [1800, 'قوي'], [2100, 'خبير'], [2400, 'أستاذ']];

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
        if (fi === files[0]) {
          var rl = document.createElement('i');
          rl.className = 'co co-rank';
          rl.textContent = rank;
          d.appendChild(rl);
        }
        if (rank === ranks[7]) {
          var fl = document.createElement('i');
          fl.className = 'co co-file';
          fl.textContent = FILES[fi];
          d.appendChild(fl);
        }
        board.appendChild(d);
      });
    });
    try {
      if (pg.in_check()) {
        var ksq = kingSquare(pg, pg.turn());
        var kel = ksq ? board.querySelector('[data-sq="' + ksq + '"]') : null;
        if (kel) kel.classList.add('check');
      }
    } catch (e) { }
    renderArrow();
  }

  function kingSquare(g, color) {
    for (var i = 0; i < 64; i++) {
      var sq = FILES[i % 8] + (8 - Math.floor(i / 8));
      var p = null;
      try { p = g.get(sq); } catch (e) { p = null; }
      if (p && p.type === 'k' && p.color === color) return sq;
    }
    return null;
  }

  var actx = null;
  function beep(kind) {
    if (!soundOn) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      var t = actx.currentTime;
      var o = actx.createOscillator(), g = actx.createGain();
      var f = kind === 'cap' ? 210 : (kind === 'check' ? 690 : 430);
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.72, t + 0.06);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(kind === 'check' ? 0.14 : 0.09, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + 0.15);
    } catch (e) { }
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
    if (arrowOffBot && (vsEngine || vsStyle)) return;
    if (!arrowOn || !curEval || !curEval.best || !/^[a-h][1-8][a-h][1-8]/.test(curEval.best)) return;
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

  function promoPicker(color, cb) {
    var wrap = document.createElement('div');
    wrap.className = 'promo';
    var box = document.createElement('div');
    box.className = 'promo-box';
    ['q', 'r', 'b', 'n'].forEach(function (t) {
      var b = document.createElement('button');
      b.className = 'promo-btn';
      var sp = document.createElement('span');
      sp.className = 'pc ' + color + t;
      b.appendChild(sp);
      b.onclick = function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); cb(t); };
      box.appendChild(b);
    });
    wrap.appendChild(box);
    wrap.addEventListener('click', function (e) {
      if (e.target !== wrap) return;
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      cb(null);
    });
    document.body.appendChild(wrap);
  }

  function doMove(from, to) {
    var pc = null;
    try { pc = pg.get(from); } catch (e) { pc = null; }
    if (pc && pc.type === 'p' && (to.charAt(1) === '8' || to.charAt(1) === '1')) {
      sel = null; targets = null;
      promoPicker(pc.color, function (t) {
        if (!t) { renderBoard(); return; }
        playMove(from, to, t);
      });
      return;
    }
    playMove(from, to, 'q');
  }

  function playMove(from, to, promo) {
    var prevFen = pg.fen();
    var white = pg.turn() === 'w';
    var mv;
    try { mv = pg.move({ from: from, to: to, promotion: promo || 'q' }); } catch (e) { mv = null; }
    if (!mv) { sel = null; targets = null; renderBoard(); return; }
    sel = null; targets = null;
    lastMove = { from: from, to: to };
    var row = { san: mv.san, white: white, tag: null, loss: 0, from: from, to: to };
    playRows.push(row);
    beep(mv.flags.indexOf('c') >= 0 ? 'cap' : ((mv.san.indexOf('+') >= 0 || mv.san.indexOf('#') >= 0) ? 'check' : 'move'));
    renderBoard();
    animateMove($('board'), from, to, flip);
    renderPlay();
    setLive(row);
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
      setLive(row);
      renderPlay();
      renderArrow();
      if (eBefore) showTip(prevFen, row, eBefore);
      else $('tip').textContent = 'التقييم كان لسا عم يجهز، النقلة ما انصنّفت.';
      maybeEngineMove();
    });
  }

  var vg = null, vSel = null, vTargets = null;

  function paintBoardEl(el, game, lastUci) {
    el.innerHTML = '';
    var toSq = lastUci && lastUci.length >= 4 ? lastUci.slice(2, 4) : null;
    for (var rank = 8; rank >= 1; rank--) {
      for (var fi = 0; fi < 8; fi++) {
        var sq = FILES[fi] + rank;
        var d = document.createElement('div');
        d.className = 'sq ' + ((fi + rank) % 2 === 1 ? 'dark' : 'light');
        d.setAttribute('data-sq', sq);
        var p = game.get(sq);
        if (p) {
          var sp = document.createElement('span');
          sp.className = 'pc ' + p.color + p.type;
          d.appendChild(sp);
        }
        if (lastUci && (sq === lastUci.slice(0, 2) || sq === toSq)) d.classList.add('last');
        if (vSel === sq) d.classList.add('sel');
        if (vTargets && vTargets.indexOf(sq) >= 0) { d.classList.add('tgt'); if (game.get(sq)) d.classList.add('cap'); }
        if (fi === 0) {
          var rl2 = document.createElement('i');
          rl2.className = 'co co-rank';
          rl2.textContent = rank;
          d.appendChild(rl2);
        }
        if (rank === 1) {
          var fl2 = document.createElement('i');
          fl2.className = 'co co-file';
          fl2.textContent = FILES[fi];
          d.appendChild(fl2);
        }
        el.appendChild(d);
      }
    }
    try {
      if (game.in_check()) {
        var ksq2 = kingSquare(game, game.turn());
        var kel2 = ksq2 ? el.querySelector('[data-sq="' + ksq2 + '"]') : null;
        if (kel2) kel2.classList.add('check');
      }
    } catch (e) { }
  }

  // drag with the finger, or tap the piece then tap the square
  function wireBoard(el, api) {
    var ghost = null, fromSq = null, startX = 0, startY = 0, size = 0;
    function sqAt(x, y) {
      var t = document.elementFromPoint(x, y);
      while (t && !(t.classList && t.classList.contains('sq'))) t = t.parentElement;
      return t ? t.getAttribute('data-sq') : null;
    }
    function dropGhost() {
      if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
      ghost = null;
    }
    el.addEventListener('pointerdown', function (e) {
      if (api.busy()) return;
      var t = e.target;
      while (t && !(t.classList && t.classList.contains('sq'))) t = t.parentElement;
      if (!t) return;
      var sq = t.getAttribute('data-sq');
      if (api.isTarget(sq)) { api.move(api.selected(), sq); e.preventDefault(); return; }
      if (!api.own(sq)) { api.select(null); return; }
      api.select(sq);
      fromSq = sq; startX = e.clientX; startY = e.clientY;
      var pc = t.querySelector('.pc');
      if (pc) {
        size = t.getBoundingClientRect().width;
        ghost = document.createElement('div');
        ghost.className = 'dragpc ' + pc.className;
        ghost.style.width = size + 'px';
        ghost.style.height = size + 'px';
        ghost.style.left = (e.clientX - size / 2) + 'px';
        ghost.style.top = (e.clientY - size / 2) + 'px';
        document.body.appendChild(ghost);
        try { el.setPointerCapture(e.pointerId); } catch (err) { }
      }
      e.preventDefault();
    });
    el.addEventListener('pointermove', function (e) {
      if (!ghost) return;
      ghost.style.left = (e.clientX - size / 2) + 'px';
      ghost.style.top = (e.clientY - size / 2) + 'px';
      e.preventDefault();
    });
    el.addEventListener('pointerup', function (e) {
      if (!ghost) return;
      dropGhost();
      var sq = sqAt(e.clientX, e.clientY);
      var moved = Math.abs(e.clientX - startX) > 6 || Math.abs(e.clientY - startY) > 6;
      if (moved && sq && sq !== fromSq) {
        if (api.isTarget(sq)) api.move(fromSq, sq); else api.select(null);
      }
      fromSq = null;
      e.preventDefault();
    });
    el.addEventListener('pointercancel', function () { dropGhost(); fromSq = null; });
  }

  wireBoard($('board'), {
    busy: function () { return playBusy; },
    own: function (sq) { var p = pg.get(sq); return !!(p && p.color === pg.turn()); },
    isTarget: function (sq) { return !!(targets && targets.indexOf(sq) >= 0); },
    selected: function () { return sel; },
    select: function (sq) {
      if (!sq) { sel = null; targets = null; renderBoard(); return; }
      sel = sq;
      targets = pg.moves({ square: sq, verbose: true }).map(function (m) { return m.to; });
      renderBoard();
    },
    move: function (from, to) { doMove(from, to); }
  });

  // ---- live rating badge above the board ----
  function setLive(row) {
    var b = $('livebadge');
    if (!b) return;
    if (!row || !row.tag) {
      b.className = 'badge';
      b.textContent = row ? '…' : '—';
    } else {
      b.className = 'badge ' + TAGS[row.tag].c;
      b.textContent = TAGS[row.tag].l;
    }
    var sEl = $('livesan');
    if (sEl) sEl.textContent = row ? row.san : '';
  }

  // ---- light piece animation (can be switched off) ----
  function animateMove(el, from, to, isFlip) {
    if (!animOn || !el || !from || !to) return;
    var dest = el.querySelector('[data-sq="' + to + '"]');
    if (!dest) return;
    var pcEl = dest.querySelector('.pc');
    if (!pcEl) return;
    var a = xyOf(from, isFlip), b = xyOf(to, isFlip);
    var size = dest.getBoundingClientRect().width || (el.getBoundingClientRect().width / 8);
    var dx = (a.x - b.x) * size, dy = (a.y - b.y) * size;
    if (!dx && !dy) return;
    pcEl.style.transition = 'none';
    pcEl.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        pcEl.style.transition = 'transform 150ms cubic-bezier(.2,.75,.25,1)';
        pcEl.style.transform = 'translate(0,0)';
      });
    });
  }

  // ---- "best move" switch ----
  function setHint(on) {
    arrowOn = !!on;
    lsSet('chessra.hint', arrowOn ? '1' : '0');
    var b = $('btn-hint');
    if (b) {
      b.classList.toggle('hint-on', arrowOn);
      b.textContent = arrowOn ? 'أفضل نقلة: شغّالة' : 'أفضل نقلة: مطفية';
    }
    renderArrow();
  }

  function setAnim(on) {
    animOn = !!on;
    lsSet('chessra.anim', animOn ? '1' : '0');
  }

  // ---- opponent engine (shares the main worker so phones keep one engine) ----
  function applyLevel(w) {
    var lv = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, engLevel - 1))];
    w = w || engine();
    w.postMessage('setoption name MultiPV value 1');
    w.postMessage('setoption name UCI_LimitStrength value true');
    w.postMessage('setoption name UCI_Elo value ' + lv[0]);
    w.postMessage('setoption name Skill Level value ' + Math.max(0, Math.min(20, (engLevel - 1) * 3)));
    var lb = $('eng-level');
    if (lb) lb.textContent = lv[1];
  }
  function rawBest(fen) {
    return new Promise(function (resolve) {
      var w = engine(), got = false;
      applyLevel(w);
      var t = setTimeout(function () {
        if (got) return; got = true; w.onmessage = null; resolve(null);
      }, 10000);
      w.onmessage = function (e) {
        var line = typeof e.data === 'string' ? e.data : (e.data && e.data.data) || '';
        if (line.indexOf('bestmove') !== 0) return;
        if (got) return; got = true;
        clearTimeout(t); w.onmessage = null;
        resolve(line.split(' ')[1]);
      };
      w.postMessage('position fen ' + fen);
      w.postMessage('go movetime ' + (250 + engLevel * 90));
    });
  }
  function engBest(fen, cb) {
    var p = chain.then(function () { return rawBest(fen); });
    chain = p.then(function () { }, function () { });
    p.then(function (bm) { cb(bm); }, function () { cb(null); });
  }
  function maybeEngineMove() {
    if ((!vsEngine && !vsStyle) || engThinking) return;
    try { if (pg.game_over()) return; } catch (e) { }
    if (pg.turn() === userSide) return;
    engThinking = true; playBusy = true;
    $('tip').textContent = vsStyle ? 'بوت أسلوبك عم يفكّر…' : 'المحرك عم يفكّر…';
    var fen = pg.fen();
    if (vsStyle) {
      styleBotMove(function (from, to, promo) {
        engThinking = false;
        if (!from) { playBusy = false; return; }
        playMove(from, to, promo || 'q');
      });
      return;
    }
    engBest(fen, function (bm) {
      engThinking = false;
      if (!bm || bm === '(none)' || bm.length < 4) { playBusy = false; return; }
      playMove(bm.slice(0, 2), bm.slice(2, 4), bm[4] || 'q');
    });
  }

  // ---- saved games on this device ----
  function savedGames() {
    try { var a = JSON.parse(lsGet('chessra.saved', '[]')); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function setSaved(list) { lsSet('chessra.saved', JSON.stringify(list.slice(0, 60))); }
  function saveGameNow(pgnStr, movesCount) {
    if (!pgnStr || !movesCount) return false;
    var list = savedGames();
    list.unshift({ id: 'g' + Date.now(), at: Date.now(), pgn: pgnStr, moves: movesCount });
    setSaved(list);
    renderSaved();
    return true;
  }
  function saveCurrent() {
    if (saveGameNow(pg.pgn(), pg.history().length)) $('tip').textContent = 'انحفظت المباراة ✓ — تبويب «محفوظات»';
    else $('tip').textContent = 'ما في نقلات تحفظها.';
  }
  function openSaved(id) {
    var g = savedGames().filter(function (x) { return x.id === id; })[0];
    if (!g) return;
    var c = new Chess(), ok = false;
    try { ok = c.load_pgn(g.pgn); } catch (e) { ok = false; }
    if (!ok) return;
    pg = c;
    sel = null; targets = null; curEval = null;
    var hist = pg.history({ verbose: true });
    playRows = hist.map(function (m) {
      return { san: m.san, white: (m.color === 'w'), tag: null, loss: 0, from: m.from, to: m.to };
    });
    lastMove = hist.length ? { from: hist[hist.length - 1].from, to: hist[hist.length - 1].to } : null;
    setLive(playRows[playRows.length - 1] || null);
    setTab('play');
    renderBoard(); renderPlay();
    $('tip').textContent = 'فتحنا مباراة محفوظة — ' + hist.length + ' نقلة. عم نقيّمها بالخلفية…';
    evalCurrent().then(function () { maybeEngineMove(); });
    rateReopened(hist);
  }
  var reopenRun = 0;
  function rateReopened(hist) {
    var myRun = ++reopenRun;
    var c = new Chess(), fens = [c.fen()], ucis = [];
    hist.forEach(function (m) {
      c.move({ from: m.from, to: m.to, promotion: m.promotion });
      fens.push(c.fen());
      ucis.push(m.from + m.to + (m.promotion || ''));
    });
    var evals = [], i = 0;
    (function step() {
      if (myRun !== reopenRun || i >= fens.length) return;
      var idx = i;
      evalQ(fens[idx], 6, 1).then(function (ev) {
        if (myRun !== reopenRun) return;
        evals[idx] = ev;
        if (idx >= 1 && evals[idx - 1] && playRows[idx - 1]) {
          var k = idx - 1;
          var r = classifyMove(fens[k], fens[k + 1], ucis[k], evals[k], ev, (k % 2 === 0));
          playRows[k].tag = r.tag; playRows[k].loss = r.loss;
          playRows[k].cpBefore = r.cpBefore; playRows[k].cpAfter = r.cpAfter;
          if (k % 4 === 0 || idx === fens.length - 1) renderPlay();
        }
        i = idx + 1;
        setTimeout(step, 0);
      }, function () { i = idx + 1; setTimeout(step, 0); });
    })();
  }
  function delSaved(id) {
    setSaved(savedGames().filter(function (x) { return x.id !== id; }));
    renderSaved();
  }
  function renderSaved() {
    var box = $('savedlist');
    if (!box) return;
    var list = savedGames();
    box.innerHTML = '';
    var empty = $('saved-empty');
    if (empty) empty.classList.toggle('hide', list.length > 0);
    list.forEach(function (g) {
      var el = document.createElement('div');
      el.className = 'g';
      var d = new Date(g.at);
      var when = '';
      try { when = d.toLocaleDateString('ar-EG') + ' · ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }); }
      catch (e) { when = d.toLocaleString(); }
      el.innerHTML = '<div><div class="who">' + (g.moves || 0) + ' نقلة</div><div class="meta">' + esc(when) + '</div></div>' +
        '<div class="gbtns"><button class="ghost" data-act="open">فتح</button>' +
        '<button class="ghost" data-act="an">حلّل</button>' +
        '<button class="ghost" data-act="del">حذف</button></div>';
      el.querySelector('[data-act="open"]').onclick = function () { openSaved(g.id); };
      el.querySelector('[data-act="an"]').onclick = function () { analyzeGame(g.pgn); };
      el.querySelector('[data-act="del"]').onclick = function () { delSaved(g.id); };
      box.appendChild(el);
    });
  }

  function revMove(from, to) {
    if (!vg) return;
    var pcs = null;
    try { pcs = vg.get(from); } catch (e) { pcs = null; }
    if (pcs && pcs.type === 'p' && (to.charAt(1) === '8' || to.charAt(1) === '1')) {
      promoPicker(pcs.color, function (t) { if (t) revPlay(from, to, t); });
      return;
    }
    revPlay(from, to, 'q');
  }

  function revPlay(from, to, promo) {
    if (!vg) return;
    var mv;
    try { mv = vg.move({ from: from, to: to, promotion: promo || 'q' }); } catch (e) { mv = null; }
    if (!mv) { vSel = null; vTargets = null; paintBoardEl($('rboard'), vg, null); return; }
    var uci = from + to;
    vSel = null; vTargets = null;
    paintBoardEl($('rboard'), vg, uci);
    animateMove($('rboard'), from, to, false);
    $('rtip').className = 'tip';
    $('rtip').textContent = 'متغيّر: ' + mv.san + ' — عم نحسب…';
    evalQ(vg.fen(), PLAY_DEPTH, MULTI).then(function (e) {
      var turnW = vg.turn() === 'w';
      var txt;
      if (e.mate !== null && e.mate !== undefined) txt = 'M' + Math.abs(turnW ? e.mate : -e.mate);
      else {
        var cp = scoreCp(e), w = turnW ? cp : -cp;
        txt = (w > 0 ? '+' : '') + (w / 100).toFixed(1);
      }
      $('reval').textContent = txt;
      if (e.best && e.best.length >= 4) drawArrow($('rarrow'), e.best.slice(0, 2), e.best.slice(2, 4), false);
      else drawArrow($('rarrow'), null, null, false);
      var bs = sanOf(vg.fen(), e.best);
      $('rtip').textContent = 'متغيّر: ' + mv.san + (bs ? ' · أفضل نقلة بعدها ' + bs : '');
    });
  }

  wireBoard($('rboard'), {
    busy: function () { return false; },
    own: function (sq) { var p = vg && vg.get(sq); return !!(p && p.color === vg.turn()); },
    isTarget: function (sq) { return !!(vTargets && vTargets.indexOf(sq) >= 0); },
    selected: function () { return vSel; },
    select: function (sq) {
      if (!sq || !vg) { vSel = null; vTargets = null; paintBoardEl($('rboard'), vg, null); return; }
      vSel = sq;
      vTargets = vg.moves({ square: sq, verbose: true }).map(function (m) { return m.to; });
      paintBoardEl($('rboard'), vg, null);
    },
    move: function (from, to) { revMove(from, to); }
  });

  $('btn-hint').onclick = function () {
    setHint(!arrowOn);
    if (arrowOn) {
      var s = sanOf(pg.fen(), curEval && curEval.best);
      $('tip').textContent = s ? 'أفضل نقلة هلق: ' + s : 'عم نحسب أفضل نقلة…';
    } else {
      $('tip').textContent = 'إرشاد أفضل نقلة مطفّي.';
    }
  };
  $('btn-undo').onclick = function () {
    if (playBusy || engThinking) return;
    var max = vsEngine ? 2 : 1, moved = 0;
    for (var i = 0; i < max; i++) {
      if (!pg.undo()) break;
      moved++;
      if (vsEngine && pg.turn() === userSide) break;
    }
    if (!moved) return;
    for (var j = 0; j < moved; j++) playRows.pop();
    lastMove = playRows.length ? { from: playRows[playRows.length - 1].from, to: playRows[playRows.length - 1].to } : null;
    sel = null; targets = null;
    setLive(playRows[playRows.length - 1] || null);
    $('tip').textContent = moved > 1 ? 'رجعت ' + moved + ' نقلات.' : 'رجعت نقلة.';
    renderBoard(); renderPlay();
    evalCurrent();
  };
  $('btn-flip').onclick = function () { flip = !flip; renderBoard(); };
  $('btn-new').onclick = function () { if (!engThinking) newGame(); };
  $('btn-save').onclick = function () { saveCurrent(); };

  function analyzeGame(pgnStr) {
    if (!pgnStr) return;
    $('pgn').value = pgnStr;
    setTab('analysis');
    var tries = 0;
    (function go() {
      if (running) {
        cancelled = true;
        if (++tries > 60) return;
        setTimeout(go, 150);
        return;
      }
      start(pgnStr);
    })();
  }
  if ($('btn-analyze')) {
    $('btn-analyze').onclick = function () {
      if (!pg.history().length) { $('tip').textContent = 'ما في نقلات بعد.'; return; }
      analyzeGame(pg.pgn());
    };
  }

  function newGame() {
    pg = new Chess();
    playRows = []; sel = null; targets = null; lastMove = null; curEval = null;
    setLive(null);
    $('tip').textContent = 'لعبة جديدة. دور ' + ((!vsEngine || userSide === 'w') ? 'الأبيض' : 'الأسود') + '.';
    renderBoard(); renderPlay();
    evalCurrent().then(function () { maybeEngineMove(); });
  }

  // ---- mode switches ----
  function setMode(m) {
    if (m === 'style' && !profile) {
      setTab('style');
      styleMsg('ابنِ ملف أسلوبك أول، وبعدها بوت الأسلوب بيشتغل.');
      return;
    }
    vsEngine = (m === 'engine');
    vsStyle = (m === 'style');
    lsSet('chessra.mode', m);
    [['friend', $('mode-friend')], ['engine', $('mode-engine')], ['style', $('mode-style')]].forEach(function (p) {
      if (p[1]) p[1].classList.toggle('on', p[0] === m);
    });
    if ($('engrow')) $('engrow').classList.toggle('hide', !vsEngine);
    if ($('stylerow')) $('stylerow').classList.toggle('hide', !vsStyle);
    if (vsEngine) applyLevel();
    engThinking = false;
    newGame();
  }
  if ($('mode-friend')) $('mode-friend').onclick = function () { setMode('friend'); };
  if ($('mode-engine')) $('mode-engine').onclick = function () { setMode('engine'); };
  if ($('mode-style')) $('mode-style').onclick = function () { setMode('style'); };
  if ($('eng-strength')) {
    $('eng-strength').value = String(engLevel);
    $('eng-strength').oninput = $('eng-strength').onchange = function () {
      engLevel = parseInt(this.value, 10) || 4;
      lsSet('chessra.level', String(engLevel));
      applyLevel();
    };
  }
  if ($('eng-side')) {
    $('eng-side').textContent = userSide === 'w' ? 'ألعب أبيض' : 'ألعب أسود';
    $('eng-side').onclick = function () {
      userSide = userSide === 'w' ? 'b' : 'w';
      lsSet('chessra.side', userSide);
      this.textContent = userSide === 'w' ? 'ألعب أبيض' : 'ألعب أسود';
      flip = (userSide === 'b');
      newGame();
    };
  }
  if ($('opt-anim')) {
    $('opt-anim').checked = animOn;
    $('opt-anim').onchange = function () { setAnim(this.checked); };
  }
  if ($('btn-save2')) {
    $('btn-save2').onclick = function () {
      var txt = ($('pgn') && $('pgn').value || '').trim();
      var n = (rev.moves && rev.moves.length) || 0;
      $('btn-save2').textContent = saveGameNow(txt, n) ? 'انحفظت ✓' : 'ما في مباراة';
      setTimeout(function () { $('btn-save2').textContent = 'حفظ المباراة'; }, 2000);
    };
  }


  // ================= style profile: a bot that plays like you =================
  var STYLE_KEY = 'chessra.style', ACCT_KEY = 'chessra.acct';
  var styleBusy = false;
  var profile = null;
  try { profile = JSON.parse(lsGet(STYLE_KEY, 'null')); } catch (e) { profile = null; }

  function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

  function styleMsg(t, cls) {
    var el = $('style-msg');
    if (!el) return;
    el.textContent = t || '';
    el.className = 'msg' + (cls ? ' ' + cls : '');
  }

  // ---- local game store (IndexedDB, so hundreds of PGNs fit) ----
  var IDB = (function () {
    var db = null;
    function open() {
      return new Promise(function (res, rej) {
        if (db) return res(db);
        if (!window.indexedDB) return rej(new Error('التخزين المحلي مش متاح بهذا المتصفح.'));
        var r = indexedDB.open('chessra', 1);
        r.onupgradeneeded = function () {
          var d = r.result;
          if (!d.objectStoreNames.contains('games')) d.createObjectStore('games', { keyPath: 'id' });
        };
        r.onsuccess = function () { db = r.result; res(db); };
        r.onerror = function () { rej(r.error || new Error('ما قدرنا نفتح التخزين المحلي.')); };
      });
    }
    function store(mode) {
      return open().then(function (d) { return d.transaction('games', mode).objectStore('games'); });
    }
    return {
      put: function (rows) {
        return store('readwrite').then(function (st) {
          return new Promise(function (res, rej) {
            rows.forEach(function (r) { st.put(r); });
            st.transaction.oncomplete = function () { res(rows.length); };
            st.transaction.onerror = function () { rej(st.transaction.error); };
          });
        });
      },
      all: function () {
        return store('readonly').then(function (st) {
          return new Promise(function (res, rej) {
            var out = [], q = st.openCursor();
            q.onsuccess = function () { var c = q.result; if (c) { out.push(c.value); c.continue(); } else res(out); };
            q.onerror = function () { rej(q.error); };
          });
        });
      },
      count: function () {
        return store('readonly').then(function (st) {
          return new Promise(function (res) {
            var q = st.count();
            q.onsuccess = function () { res(q.result || 0); };
            q.onerror = function () { res(0); };
          });
        });
      },
      clear: function () {
        return store('readwrite').then(function (st) {
          return new Promise(function (res, rej) {
            st.clear();
            st.transaction.oncomplete = function () { res(true); };
            st.transaction.onerror = function () { rej(st.transaction.error); };
          });
        });
      }
    };
  })();

  // ---- optional one-off import from the user's own public account ----
  var IMPORT_LIMIT = 150;

  function apiProblem(r, site) {
    if (r.status === 403 || r.status === 429) {
      return site + ' رفض الطلب (' + r.status + '). نزّل مبارياتك كملف PGN واستخدم الرفع فوق.';
    }
    var ct = '';
    try { ct = (r.headers && r.headers.get && r.headers.get('content-type')) || ''; } catch (e) { ct = ''; }
    if (ct && ct.indexOf('json') < 0 && ct.indexOf('pgn') < 0 && ct.indexOf('text') < 0) {
      return site + ' رجّع صفحة حجب بدل البيانات. نزّل مبارياتك كملف PGN واستخدم الرفع فوق.';
    }
    return null;
  }

  function fetchChessComGames(user, onCount) {
    var u = encodeURIComponent(String(user).toLowerCase());
    var base = 'https://api.chess.com/pub/player/' + u + '/games/archives';
    return fetch(base, { headers: { Accept: 'application/json' } }).then(function (r) {
      if (r.status === 404) throw new Error('ما لقيت حساب chess.com بهذا الاسم. تأكد من الاسم أو ارفع ملف PGN.');
      var prob = apiProblem(r, 'chess.com');
      if (prob) throw new Error(prob);
      if (!r.ok) throw new Error('chess.com ما رد (' + r.status + '). جرّب بعد شوي أو ارفع ملف PGN.');
      return r.json();
    }).then(function (d) {
      var months = (d.archives || []).slice(-4).reverse();
      if (!months.length) throw new Error('هذا الحساب ما عليه مباريات محفوظة.');
      var out = [], chain = Promise.resolve();
      months.forEach(function (url) {
        chain = chain.then(function () {
          if (out.length >= IMPORT_LIMIT) return;
          return fetch(url, { headers: { Accept: 'application/json' } })
            .then(function (r) { if (!r.ok) return { games: [] }; return r.json(); })
            .then(function (j) {
              (j.games || []).forEach(function (g) {
                if (out.length >= IMPORT_LIMIT) return;
                if (!g.pgn || (g.rules && g.rules !== 'chess')) return;
                out.push({ id: 'cc-' + (g.uuid || out.length), site: 'chess.com', pgn: g.pgn });
              });
              if (onCount) onCount(out.length);
            });
        });
      });
      return chain.then(function () { return out; });
    });
  }

  function fetchLichessGames(user, onCount) {
    var url = 'https://lichess.org/api/games/user/' + encodeURIComponent(user) +
      '?max=' + IMPORT_LIMIT + '&clocks=false&evals=false&opening=true';
    return fetch(url, { headers: { Accept: 'application/x-chess-pgn' } }).then(function (r) {
      if (r.status === 404) throw new Error('ما لقيت حساب Lichess بهذا الاسم. تأكد من الاسم أو ارفع ملف PGN.');
      var prob = apiProblem(r, 'Lichess');
      if (prob) throw new Error(prob);
      if (!r.ok) throw new Error('Lichess ما رد (' + r.status + '). جرّب بعد شوي أو ارفع ملف PGN.');
      return r.text();
    }).then(function (txt) {
      if (txt.indexOf('[Event ') < 0) throw new Error('Lichess رجّع صفحة بدل المباريات. نزّل مبارياتك كملف PGN واستخدم الرفع فوق.');
      var out = [];
      txt.split(/\n\s*\n(?=\[Event )/).forEach(function (chunk, i) {
        if (chunk.indexOf('[Event ') !== 0) return;
        if (out.length >= IMPORT_LIMIT) return;
        out.push({ id: 'li-' + i, site: 'lichess', pgn: chunk });
      });
      if (onCount) onCount(out.length);
      return out;
    });
  }

  // ---- the main path: PGN files the user exports himself ----
  function splitGames(text) {
    var t = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!t) return [];
    var parts = t.split(/\n\s*\n(?=\[Event )/);
    if (parts.length === 1 && t.indexOf('[Event ') < 0) parts = t.split(/\n\s*\n/);
    var out = [];
    parts.forEach(function (p, i) {
      var g = p.trim();
      if (g.length < 20) return;
      out.push({ id: 'f-' + Date.now() + '-' + i, site: 'ملف PGN', pgn: g });
    });
    return out;
  }

  function pickMe(games, typed) {
    if (typed) return typed;
    var counts = {};
    games.forEach(function (g) {
      var c = new Chess();
      try { if (!c.load_pgn(g.pgn)) return; } catch (e) { return; }
      var h = {};
      try { h = c.header() || {}; } catch (e) { h = {}; }
      [h.White, h.Black].forEach(function (n) { if (n) counts[n] = (counts[n] || 0) + 1; });
    });
    var best = '', bn = 0;
    Object.keys(counts).forEach(function (k) { if (counts[k] > bn) { bn = counts[k]; best = k; } });
    return best;
  }

  function readFiles(files, cb) {
    var texts = [], i = 0;
    (function next() {
      if (i >= files.length) { cb(texts.join('\n\n')); return; }
      var f = files[i++];
      var fr = new FileReader();
      fr.onload = function () { texts.push(String(fr.result || '')); next(); };
      fr.onerror = function () { next(); };
      fr.readAsText(f);
    })();
  }

  function ingestText(text, label) {
    var games = splitGames(text);
    if (!games.length) { styleMsg('ما لقينا مباريات بالنص. تأكد إنه PGN فيه نقلات.', 'bad'); return; }
    var typed = ($('style-user') && $('style-user').value || '').trim().replace(/^@/, '');
    var me = pickMe(games, typed);
    if (!me) { styleMsg('ما قدرنا نعرف اسمك من الملفات. اكتب اسمك بحقل الاسم بالأسفل.', 'bad'); return; }
    styleMsg('عم نحلّل ' + games.length + ' مباراة…');
    setTimeout(function () {
      var prof;
      try { prof = buildProfile(games, me, label); }
      catch (e) { styleMsg(e && e.message ? e.message : 'ما قدرنا نبني ملف الأسلوب.', 'bad'); return; }
      profile = prof;
      lsSet(STYLE_KEY, JSON.stringify(prof));
      lsSet(ACCT_KEY, JSON.stringify({ site: label, user: me, at: Date.now() }));
      IDB.put(games.map(function (g, i) { return { id: g.id || ('f' + i), site: label, pgn: g.pgn }; })).catch(function () { });
      renderStyle();
      styleMsg('خلص — ملف أسلوبك جاهز (' + prof.games + ' مباراة).', 'ok');
    }, 30);
  }

  function prettifyOpen(url) {
    if (!url) return '';
    var seg = String(url).split('/').pop() || '';
    return seg.replace(/-/g, ' ').replace(/%20/g, ' ').trim();
  }

  // ---- turning games into numbers ----
  function analyzePgn(pgn, me) {
    var c = new Chess(), ok = false;
    try { ok = c.load_pgn(pgn); } catch (e) { ok = false; }
    if (!ok) return null;
    var h = {};
    try { h = c.header() || {}; } catch (e) { h = {}; }
    var m = String(me).toLowerCase();
    var iAmW = String(h.White || '').toLowerCase() === m;
    var iAmB = String(h.Black || '').toLowerCase() === m;
    if (!iAmW && !iAmB) return null;
    if (h.FEN) return null;                    // not a normal game from the start
    var moves = c.history({ verbose: true });
    if (!moves.length || moves.length < 8) return null;
    var g = new Chess(), san = [];
    var caps = 0, checks = 0, ks = 0, myMoves = 0, castlePly = 0, firstCap = 0;
    for (var i = 0; i < moves.length; i++) {
      var mv = moves[i], moverWhite = (i % 2 === 0), mine = (moverWhite === iAmW);
      if (mine) {
        myMoves++;
        if (mv.flags.indexOf('c') >= 0) caps++;
        if (mv.san.indexOf('+') >= 0 || mv.san.indexOf('#') >= 0) checks++;
        if (!castlePly && (mv.san === 'O-O' || mv.san === 'O-O-O')) castlePly = i + 1;
        var f = mv.to.charAt(0), rk = parseInt(mv.to.charAt(1), 10);
        var ksSide = (f >= 'f' && f <= 'h') && (iAmW ? rk >= 5 : rk <= 4);
        if (ksSide && i < 24) ks++;
      }
      if (!firstCap && mv.flags.indexOf('c') >= 0) firstCap = i + 1;
      try { g.move({ from: mv.from, to: mv.to, promotion: mv.promotion }); } catch (e) { break; }
      san.push(mv.san);
    }
    var res = h.Result || '*';
    var myRes = res === '1-0' ? (iAmW ? 'w' : 'l') : (res === '0-1' ? (iAmW ? 'l' : 'w') : 'd');
    var elo = parseInt(iAmW ? h.WhiteElo : h.BlackElo, 10) || 0;
    return {
      san: san, open: h.Opening || prettifyOpen(h.ECOUrl) || h.ECO || san.slice(0, 6).join(' '), res: myRes,
      caps: caps, checks: checks, ks: ks, myMoves: myMoves, castlePly: castlePly,
      firstCap: firstCap, plies: moves.length, elo: elo
    };
  }

  function buildProfile(games, me, site) {
    var rows = [];
    for (var i = 0; i < games.length; i++) {
      var a = analyzePgn(games[i].pgn, me);
      if (a) rows.push(a);
    }
    if (rows.length < 3) throw new Error('لقيت ' + rows.length + ' مباراة بس — محتاج ٣ على الأقل.');
    var elos = rows.map(function (r) { return r.elo; }).filter(function (x) { return x > 0; })
      .sort(function (a, b) { return a - b; });
    var rating = elos.length ? elos[Math.floor(elos.length / 2)] : 0;
    var opens = {}, lines = {}, plies = 0, caps = 0, checks = 0, ks = 0, myMoves = 0;
    var castle = [], firsts = [], W = 0, L = 0, D = 0;
    rows.forEach(function (r) {
      var o = opens[r.open] || (opens[r.open] = { n: 0, w: 0, d: 0, l: 0 });
      o.n++;
      if (r.res === 'w') { o.w++; W++; } else if (r.res === 'l') { o.l++; L++; } else { o.d++; D++; }
      var key = r.san.slice(0, 8).join(' ');
      lines[key] = (lines[key] || 0) + 1;
      plies += r.plies; caps += r.caps; checks += r.checks; ks += r.ks; myMoves += r.myMoves;
      if (r.castlePly) castle.push(r.castlePly);
      if (r.firstCap) firsts.push(r.firstCap);
    });
    var n = rows.length;
    function avg(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; }
    var openList = Object.keys(opens).map(function (k) {
      var o = opens[k];
      return { name: k, n: o.n, w: o.w, d: o.d, l: o.l };
    }).sort(function (a, b) { return b.n - a.n; }).slice(0, 6);
    var lineList = Object.keys(lines).map(function (k) {
      return { seq: k.split(' '), n: lines[k] };
    }).sort(function (a, b) { return b.n - a.n; }).slice(0, 12);
    var castleAvg = avg(castle);
    var prof = {
      v: 1, site: site, user: me, at: Date.now(), games: n,
      rating: rating, plies: Math.round(plies / n),
      open: openList, lines: lineList,
      castleAvg: Math.round(castleAvg * 10) / 10,
      castleEarly: castle.length ? castle.filter(function (x) { return x <= 12; }).length / castle.length : 0,
      ksPct: myMoves ? ks / myMoves : 0,
      capsPer: Math.round((caps / n) * 10) / 10,
      checksPer: Math.round((checks / n) * 10) / 10,
      firstTrade: Math.round(avg(firsts) * 10) / 10,
      w: W, d: D, l: L
    };
    prof.aggr = Math.round((clamp01((prof.ksPct - 0.04) / 0.18) * 0.6 + clamp01(prof.checksPer / 2) * 0.4) * 100) / 100;
    prof.trade = Math.round(clamp01((prof.capsPer - 2) / 10) * 100) / 100;
    return prof;
  }

  // ---- the style tab ----
  function styleLabel(p) {
    var a = p.aggr, t = p.trade;
    var play = a > 0.6 ? 'هجومي' : (a < 0.35 ? 'هادئ' : 'متوازن');
    var tr = t > 0.6 ? 'بيبادل كتير' : (t < 0.35 ? 'بيحافظ على قطعه' : 'تبادلي بالوسط');
    return play + ' · ' + tr;
  }

  function renderStyle() {
    var box = $('style-profile');
    if (!box) return;
    var acct = null;
    try { acct = JSON.parse(lsGet(ACCT_KEY, 'null')); } catch (e) { acct = null; }
    if (acct) {
      if ($('style-user') && !$('style-user').value) $('style-user').value = acct.user || '';
      if ($('style-site') && acct.site) $('style-site').value = acct.site;
    }
    if (!profile) {
      box.innerHTML = '<p class="msg">ما في ملف أسلوب بعد.</p>';
      if ($('style-goban')) $('style-goban').classList.add('hide');
      return;
    }
    if ($('style-goban')) $('style-goban').classList.remove('hide');
    var p = profile;
    var d = new Date(p.at);
    var when = '';
    try { when = d.toLocaleDateString('ar-EG'); } catch (e) { when = ''; }
    var total = p.w + p.d + p.l;
    var html = '';
    html += '<div class="statgrid">';
    html += '<div class="stat"><div class="k">المباريات</div><div class="v">' + p.games + '</div><div class="s">' + esc(p.site) + ' · ' + esc(p.user) + '</div></div>';
    html += '<div class="stat"><div class="k">تقييمك</div><div class="v">' + (p.rating || '—') + '</div><div class="s">' + (total ? p.w + ' فوز / ' + p.d + ' تعادل / ' + p.l + ' خسارة' : '') + '</div></div>';
    html += '<div class="stat"><div class="k">نمطك</div><div class="v" style="font-size:14px">' + esc(styleLabel(p)) + '</div><div class="s">من نقلاتك بالـ٢٤ الأولى</div></div>';
    html += '<div class="stat"><div class="k">التبييت</div><div class="v">' + (p.castleAvg ? 'نقلة ' + p.castleAvg : '—') + '</div><div class="s">' + Math.round(p.castleEarly * 100) + '% بيّت بدري</div></div>';
    html += '<div class="stat"><div class="k">تبادل القطع</div><div class="v">' + p.capsPer + '</div><div class="s">أكلات بالمباراة (متوسط)</div></div>';
    html += '<div class="stat"><div class="k">أول تبادل</div><div class="v">' + (p.firstTrade ? 'نقلة ' + p.firstTrade : '—') + '</div><div class="s">متوسط طول المباراة ' + p.plies + ' نقلة</div></div>';
    html += '</div>';
    if (p.open && p.open.length) {
      html += '<h2 class="h2">افتتاحياتك الأكثر</h2>';
      p.open.forEach(function (o) {
        var sc = o.n ? Math.round(((o.w + o.d * 0.5) / o.n) * 100) : 0;
        html += '<div class="opl"><span class="on">' + esc(o.name) + '</span><span class="oc">' + o.n + ' مرة · ' + sc + '%</span></div>';
      });
    }
    html += '<p class="setnote" style="margin-top:12px">آخر تحديث: ' + esc(when) + ' · البوت بيستخدم هالأرقام باختيار نقلاته.</p>';
    box.innerHTML = html;
  }

  function doStyleFetch() {
    if (styleBusy) return;
    var site = $('style-site') ? $('style-site').value : 'chess.com';
    var user = ($('style-user') ? $('style-user').value : '').trim().replace(/^@/, '');
    if (!user) { styleMsg('اكتب اسم الحساب، أو ارفع ملف PGN فوق.'); return; }
    styleBusy = true;
    if ($('style-fetch')) $('style-fetch').disabled = true;
    styleMsg('عم نجيب مبارياتك من ' + site + ' (مرة وحدة، بحد ' + IMPORT_LIMIT + ' مباراة)…');
    var fn = site === 'lichess' ? fetchLichessGames : fetchChessComGames;
    fn(user, function (n) { styleMsg('نزّلنا ' + n + ' مباراة…'); })
      .then(function (games) {
        if (!games.length) throw new Error('ما لقيت مباريات على هذا الحساب.');
        styleMsg('عم نحلّل ' + games.length + ' مباراة…');
        return new Promise(function (res, rej) {
          setTimeout(function () {
            try { res(buildProfile(games, user, site)); } catch (e) { rej(e); }
          }, 30);
        }).then(function (prof) {
          IDB.put(games.map(function (g) { return { id: g.id, site: g.site, pgn: g.pgn }; })).catch(function () { });
          return prof;
        });
      })
      .then(function (prof) {
        profile = prof;
        lsSet(STYLE_KEY, JSON.stringify(prof));
        lsSet(ACCT_KEY, JSON.stringify({ site: site, user: user, at: Date.now() }));
        renderStyle();
        styleMsg('خلص — ملف أسلوبك جاهز (' + prof.games + ' مباراة).', 'ok');
      })
      .catch(function (err) {
        styleMsg(err && err.message ? err.message : 'صار خطأ بالتحميل. جرّب كمان مرة أو ارفع ملف PGN.', 'bad');
      })
      .then(function () {
        styleBusy = false;
        if ($('style-fetch')) $('style-fetch').disabled = false;
      });
  }

  function clearStyle(all) {
    var p = IDB.clear().catch(function () { });
    p.then(function () {
      try { LS.removeItem(STYLE_KEY); LS.removeItem(ACCT_KEY); } catch (e) { }
      profile = null;
      if (all) {
        ['chessra.hint', 'chessra.anim', 'chessra.mode', 'chessra.level', 'chessra.side',
          'chessra.arrowoff', 'chessra.saved'].forEach(function (k) { try { LS.removeItem(k); } catch (e) { } });
        playRows = []; pg = new Chess(); lastMove = null; curEval = null;
        arrowOn = true; animOn = true; vsEngine = false; vsStyle = false;
        if ($('mode-friend')) $('mode-friend').classList.add('on');
        if ($('mode-engine')) $('mode-engine').classList.remove('on');
        if ($('mode-style')) $('mode-style').classList.remove('on');
        if ($('engrow')) $('engrow').classList.add('hide');
        if ($('stylerow')) $('stylerow').classList.add('hide');
        renderBoard(); renderPlay(); renderSaved(); setHint(true); setAnim(true);
      }
      renderStyle();
      styleMsg(all ? 'امسحت كل شي من هذا الجهاز.' : 'امسحت بيانات الحساب من هذا الجهاز.', 'ok');
      var m = $('set-msg');
      if (m) m.textContent = all ? 'امسحت كل شي من هذا الجهاز.' : 'امسحت بيانات الحساب من هذا الجهاز.';
    });
  }

  // ---- the bot itself ----
  function bookMove() {
    if (!profile || !profile.lines || !profile.lines.length) return null;
    var hist = pg.history();
    var best = null;
    profile.lines.forEach(function (L) {
      if (!L.seq || L.seq.length <= hist.length) return;
      for (var i = 0; i < hist.length; i++) if (L.seq[i] !== hist[i]) return;
      var nxt = L.seq[hist.length];
      if (!nxt) return;
      if (!best || L.n > best.n) best = { san: nxt, n: L.n };
    });
    if (!best) return null;
    try {
      var c = new Chess(pg.fen());
      var mv = c.move(best.san);
      if (!mv) return null;
      return { from: mv.from, to: mv.to, promotion: mv.promotion || 'q' };
    } catch (e) { return null; }
  }

  function styleWeight(fen, uci, rank) {
    var aggr = profile ? profile.aggr : 0.5;
    var trade = profile ? profile.trade : 0.5;
    var rating = profile && profile.rating ? profile.rating : 1400;
    var decay = [1, 0.55, 0.4, 0.28, 0.18];
    var strong = clamp01((rating - 800) / 1400);
    var base = decay[Math.min(4, rank)] * (1 - 0.45 * strong) + (rank === 0 ? 0.45 * strong : 0);
    var w = Math.max(0.02, base);
    try {
      var c = new Chess(fen);
      var mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
      if (!mv) return w;
      var isCap = mv.flags.indexOf('c') >= 0;
      var isCheck = mv.san.indexOf('+') >= 0 || mv.san.indexOf('#') >= 0;
      var toF = mv.to.charAt(0), toR = parseInt(mv.to.charAt(1), 10);
      var white = (fen.split(' ')[1] === 'w');
      var isKs = (toF >= 'f' && toF <= 'h') && (white ? toR >= 5 : toR <= 4);
      if (isCap) w *= (0.55 + 1.9 * trade);
      else w *= (0.75 + 0.6 * (1 - trade));
      if (isCheck) w *= (0.75 + 1.5 * aggr);
      if (isKs) w *= (0.8 + 1.6 * aggr);
      var moveNo = parseInt(fen.split(' ')[5], 10) || 1;
      if (mv.piece === 'q' && moveNo < 6) w *= (0.6 + 0.8 * aggr);
    } catch (e) { }
    return w;
  }

  function blunderChance() {
    var r = (profile && profile.rating) ? profile.rating : 1200;
    return clamp01((1200 - r) / 1200) * 0.35;
  }

  function styleBotMove(cb) {
    var bm = bookMove();
    if (bm) { cb(bm.from, bm.to, bm.promotion); return; }
    var fen = pg.fen();
    evalQ(fen, 9, 5).then(function (e) {
      var lines = (e && e.lines) ? e.lines.slice().sort(function (a, b) { return a.idx - b.idx; }) : [];
      if (!lines.length || !lines[0].move) { cb(null); return; }
      var cands = [];
      lines.forEach(function (L, rank) {
        if (!L.move || L.move.length < 4) return;
        cands.push({ uci: L.move, w: styleWeight(fen, L.move, rank) });
      });
      if (!cands.length) { var u = lines[0].move; cb(u.slice(0, 2), u.slice(2, 4), u[4] || 'q'); return; }
      // weaker players: sometimes just play a random legal move (keeps the bot near their level)
      if (Math.random() < blunderChance()) {
        var legal = [];
        try { legal = pg.moves({ verbose: true }); } catch (e) { legal = []; }
        if (legal.length) {
          var rm = legal[Math.floor(Math.random() * legal.length)];
          cb(rm.from, rm.to, rm.promotion || 'q');
          return;
        }
      }
      var tot = 0;
      cands.forEach(function (c) { tot += c.w; });
      var r = Math.random() * tot, acc = 0, pick = cands[0];
      for (var i = 0; i < cands.length; i++) { acc += cands[i].w; if (r <= acc) { pick = cands[i]; break; } }
      cb(pick.uci.slice(0, 2), pick.uci.slice(2, 4), pick.uci[4] || 'q');
    }, function () { cb(null); });
  }

  if ($('style-fetch')) $('style-fetch').onclick = doStyleFetch;
  if ($('style-file')) {
    var fileInput = $('style-file');
    fileInput.onchange = function () {
      var files = fileInput.files;
      if (!files || !files.length) return;
      styleMsg('عم نقرا الملف…');
      readFiles(files, function (text) {
        ingestText(text, 'ملف PGN');
        try { fileInput.value = ''; } catch (e) { }
      });
    };
  }
  if ($('style-use-paste')) {
    $('style-use-paste').onclick = function () {
      var t = ($('style-paste') && $('style-paste').value || '').trim();
      if (!t) { styleMsg('الصق مبارياتك بصندوق النص أول.'); return; }
      ingestText(t, 'نص ملصوق');
    };
  }
  if ($('style-clear')) $('style-clear').onclick = function () { clearStyle(false); };
  if ($('set-clear-style')) $('set-clear-style').onclick = function () { clearStyle(false); };
  if ($('set-clear-all')) $('set-clear-all').onclick = function () { clearStyle(true); };
  if ($('style-goban')) $('style-goban').onclick = function () { setMode('style'); setTab('play'); };
  if ($('style-play-side')) {
    $('style-play-side').textContent = userSide === 'w' ? 'ألعب أبيض' : 'ألعب أسود';
    $('style-play-side').onclick = function () {
      userSide = userSide === 'w' ? 'b' : 'w';
      lsSet('chessra.side', userSide);
      this.textContent = userSide === 'w' ? 'ألعب أبيض' : 'ألعب أسود';
      flip = (userSide === 'b');
      newGame();
    };
  }
  if ($('opt-arrow-off')) {
    $('opt-arrow-off').checked = arrowOffBot;
    $('opt-arrow-off').onchange = function () {
      arrowOffBot = this.checked;
      lsSet('chessra.arrowoff', arrowOffBot ? '1' : '0');
      renderArrow();
    };
  }
  if ($('opt-hint')) {
    $('opt-hint').checked = arrowOn;
    $('opt-hint').onchange = function () { setHint(this.checked); };
  }
  if ($('opt-sound')) {
    $('opt-sound').checked = soundOn;
    $('opt-sound').onchange = function () {
      soundOn = this.checked;
      lsSet('chessra.sound', soundOn ? '1' : '0');
      if (soundOn) beep('move');
    };
  }
  if ($('app-ver')) {
    var vv = '';
    try { if (window.ChessApp && window.ChessApp.version) vv = ' · ' + window.ChessApp.version(); } catch (e) { }
    $('app-ver').textContent = 'الإصدار 1.3' + vv;
  }

  setHint(arrowOn);
  setAnim(animOn);
  if ($('mode-friend')) { $('mode-friend').classList.toggle('on', !vsEngine); $('mode-engine').classList.toggle('on', vsEngine); }
  if ($('engrow')) $('engrow').classList.toggle('hide', !vsEngine);
  if (vsEngine) applyLevel();
  renderSaved();
  renderStyle();
  renderBoard();
  renderPlay();
  evalCurrent();
})();
