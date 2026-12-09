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
  var DEPTH = 14;
  var PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  $('tab-cc').onclick = function () { setTab(true); };
  $('tab-pgn').onclick = function () { setTab(false); };
  function setTab(cc) {
    $('tab-cc').classList.toggle('on', cc);
    $('tab-pgn').classList.toggle('on', !cc);
    $('pane-cc').classList.toggle('hide', !cc);
    $('pane-pgn').classList.toggle('hide', cc);
  }

  var worker = null, onLine = null, cancelled = false;
  function engine() {
    if (worker) return worker;
    worker = new Worker('stockfish.wasm.js');
    worker.onmessage = function (e) {
      var line = typeof e.data === 'string' ? e.data : (e.data && e.data.data) || '';
      if (onLine) onLine(line);
    };
    worker.postMessage('uci');
    worker.postMessage('isready');
    return worker;
  }
  function evalPos(fen, depth) {
    return new Promise(function (resolve) {
      var w = engine(), cp = 0, mate = null, best = null, done = false;
      var timer = setTimeout(function () { finish(); }, 25000);
      function finish() {
        if (done) return; done = true; onLine = null; clearTimeout(timer);
        resolve({ cp: cp, mate: mate, best: best });
      }
      onLine = function (line) {
        if (line.indexOf('info') === 0 && line.indexOf(' score ') >= 0) {
          var m = /score (cp|mate) (-?\d+)/.exec(line);
          if (m) {
            if (m[1] === 'cp') { cp = parseInt(m[2], 10); mate = null; }
            else { mate = parseInt(m[2], 10); cp = 0; }
          }
        } else if (line.indexOf('bestmove') === 0) {
          best = line.split(' ')[1];
          finish();
        }
      };
      w.postMessage('position fen ' + fen);
      w.postMessage('go depth ' + depth);
    });
  }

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

  function classify(fens, ucis, evals) {
    var rows = [];
    for (var i = 0; i < ucis.length; i++) {
      var e0 = evals[i], e1 = evals[i + 1];
      var white = (i % 2 === 0);
      var cpBefore = scoreCp(e0);
      var cpAfter = -scoreCp(e1);
      var loss = Math.max(0, Math.min(2000, cpBefore - cpAfter));
      var best = e0 && e0.best;
      var tag;
      if (loss < 2) tag = 'best';
      else if (loss < 15) tag = 'excellent';
      else if (loss < 60) tag = 'good';
      else if (loss < 120) tag = 'inaccuracy';
      else if (loss < 300) tag = 'mistake';
      else tag = 'blunder';
      if (best && ucis[i] === best && loss < 50) tag = 'best';
      if (loss <= 30 && cpAfter >= -50 && cpBefore <= 600) {
        var m1 = matCount(fens[i + 1]);
        var mine1 = white ? m1.w : m1.b;
        var reply = e1 && e1.best, lost = 0;
        if (reply && reply.length >= 4) {
          try {
            var cc = new Chess(fens[i + 1]);
            var mv = cc.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: reply[4] || 'q' });
            if (mv) {
              var m2 = matCount(cc.fen());
              lost = mine1 - (white ? m2.w : m2.b);
            }
          } catch (err) { }
        }
        if (lost >= 2 && pieceValue(fens[i], ucis[i]) >= 3) tag = 'brilliant';
      }
      rows.push({ ply: i + 1, uci: ucis[i], tag: tag, loss: Math.round(loss), cpBefore: cpBefore, cpAfter: cpAfter, white: white });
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

  $('btn-fetch').onclick = function () {
    var u = $('user').value.trim().toLowerCase();
    if (!u) { $('cc-msg').textContent = 'اكتب اسم المستخدم أول.'; return; }
    $('btn-fetch').disabled = true;
    $('cc-msg').textContent = 'عم نجيب المباريات…';
    $('games').innerHTML = '';
    fetch('https://api.chess.com/pub/player/' + encodeURIComponent(u) + '/games/archives', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (j) {
        var months = j.archives || [];
        if (!months.length) throw new Error('ما في مباريات لهذا الاسم');
        return fetch(months[months.length - 1], { cache: 'no-store' }).then(function (r) { return r.json(); });
      })
      .then(function (j) {
        var games = (j.games || []).slice(-14).reverse();
        if (!games.length) { $('cc-msg').textContent = 'ما في مباريات بهذا الشهر. جرّب اسم تاني.'; return; }
        $('cc-msg').textContent = 'آخر ' + games.length + ' مباراة:';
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
      .catch(function (e) {
        $('cc-msg').textContent = 'ما قدرنا نجيب من chess.com مباشرة. الموقع ما يسمح للمتصفح يجيب المباريات (CORS). افتح المباراة عندك، Share ثم PGN، والصقها بالتبويب التاني.';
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

  var running = false, lastEvals = [];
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
      evalPos(fens[i], DEPTH).then(function (ev) {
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
      var rows = classify(fens.slice(0, evals.length), ucis.slice(0, evals.length - 1), evals);
      render(h, rows, evals, moves);
    }
    step();
  }

  function render(h, rows, evals, moves) {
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
  }
  function mvCell(r, m) {
    if (!r) return '<div class="mv"></div>';
    var t = TAGS[r.tag];
    return '<div class="mv"><span class="san" dir="ltr">' + esc(m ? m.san : r.uci) + '</span>' +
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
})();
