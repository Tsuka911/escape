/* ============================================================
   LINE共有シート（Phase 1）

   - 「候補として相談」「確定の連絡」の2モードで、LINEに貼るテキストを作る
   - 金額は手打ち（合計／1人あたりを選べる）。割り算はアプリがやる
   - 日時は LINEカレンダー（2026年3月〜）が拾いやすい漢字表記で書き出す
       登録してほしい日時 … 「12月6日(土) 10時00分」
       拾われたくない日時 … 「12/1 20:30」（空き状況の取得時刻など）
     ※相対表現（「1時間前」など）は誤検出のもとになるので使わない
   - app.js より先に読み込む（app.js が shareXxx() を呼ぶため）

   このファイルは app.js のヘルパー（parseISO / weekdayJP / pad2 / esc / el / S）を
   関数の中から使う。定数名は app.js と衝突しないよう SHARE_ 接頭辞を付けている。
   ============================================================ */

'use strict';

const SHARE_PLACE = 'リアル脱出ゲーム名古屋店';

// 「候補として相談」で1通に載せる枠の上限（これを超えた分は件数だけ書く）
const SHARE_PLAN_MAX = 12;

const SHARE_LS = {
  money: 'escape_share_money',       // 演目ごとの金額・人数の記憶 {演目名:{mode,amount,people}}
  meetBefore: 'escape_meet_before',  // 集合は開演の何分前か（既定15分）
};

const SHARE_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M21.5 2.5 2.5 10l7.5 2.5 2.5 7.5 9-17.5zM10 12.5l4.5-4.5"/></svg>';

// 共有ボタンに渡すデータの置き場。描画ごとに shareReset() で空にする
let _shareItems = [];
let _shareState = null;

function shareReset() { _shareItems = []; }

function _sharePush(payload) { return _shareItems.push(payload) - 1; }

// カード内に置く小さな共有アイコンボタン
function shareIconBtn(payload) {
  const id = _sharePush(payload);
  return `<button type="button" class="share-icon" data-share-id="${id}" ` +
    'aria-label="LINEで送る" title="LINEで送る">' + SHARE_ICON + '</button>';
}

// 検索結果の先頭などに置く横長の共有ボタン
function shareBarBtn(payload, label) {
  const id = _sharePush(payload);
  return `<button type="button" class="btn full share-bar" data-share-id="${id}">` +
    SHARE_ICON + esc(label) + '</button>';
}

// ── 書式ヘルパー ──────────────────────────────────────────

// LINEカレンダーに拾わせたい日付「12月6日(土)」
function shareDateJP(iso) {
  const d = parseISO(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日(${weekdayJP(d)})`;
}

// LINEカレンダーに拾わせたい時刻「10時00分」
function shareTimeJP(hhmm) {
  const parts = String(hhmm || '').split(':');
  if (parts.length < 2) return String(hhmm || '');
  return `${parseInt(parts[0], 10)}時${parts[1]}分`;
}

// 時刻を分だけずらす（集合時刻・終了時刻の計算用）
function shareShiftTime(hhmm, deltaMin) {
  const parts = String(hhmm || '').split(':').map(Number);
  if (parts.length < 2 || isNaN(parts[0])) return hhmm;
  let t = parts[0] * 60 + parts[1] + deltaMin;
  t = ((t % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
}

// 取得時刻など「カレンダー登録されたくない」日時はスラッシュ表記にする
function shareStampNow() {
  const n = new Date();
  return `${n.getMonth() + 1}/${n.getDate()} ${pad2(n.getHours())}:${pad2(n.getMinutes())}`;
}

function shareYen(n) { return Number(n).toLocaleString('ja-JP') + '円'; }

function shareSpecLine(item) {
  const p = [];
  if (item.type) p.push(item.type);
  if (item.max_team_size) p.push(`最大${item.max_team_size}人`);
  if (item.duration_min) p.push(`所要${item.duration_min}分`);
  if (item.price_text) p.push(item.price_text);
  return p.join(' / ');
}

// payload を {date, slots:[{time,text}]} の配列に揃える
function shareDays(item) {
  if (item.days && item.days.length) return item.days;
  return [{ date: item.date, slots: [{ time: item.time, text: item.text || '' }] }];
}

// ── 金額・集合時刻の記憶 ──────────────────────────────────

function shareLoadMoney(name) {
  try {
    const all = JSON.parse(localStorage.getItem(SHARE_LS.money)) || {};
    return all[name] || null;
  } catch (e) { return null; }
}

function shareSaveMoney(name, rec) {
  try {
    const all = JSON.parse(localStorage.getItem(SHARE_LS.money)) || {};
    all[name] = rec;
    localStorage.setItem(SHARE_LS.money, JSON.stringify(all));
  } catch (e) { /* ignore */ }
}

function shareMeetBefore() {
  const v = parseInt(localStorage.getItem(SHARE_LS.meetBefore), 10);
  return isNaN(v) ? 15 : v;
}

// 参考料金の文字列から数字だけ取り出す（「（前売）3,700円～」→ 3700）
function sharePriceHint(item) {
  if (!item.price_text) return null;
  const m = String(item.price_text).replace(/,/g, '').match(/(\d{3,6})\s*円/);
  return m ? parseInt(m[1], 10) : null;
}

// ── テキスト生成 ──────────────────────────────────────────

// 候補として相談するときの文面
function shareBuildPlanText(item) {
  const lines = [];
  lines.push(`【候補】${item.event_name}`);
  const spec = shareSpecLine(item);
  if (spec) lines.push(spec);
  lines.push('');
  lines.push(`空いている枠（${shareStampNow()} 時点）`);

  // 枠が多すぎるとLINEで読めないので、先頭から SHARE_PLAN_MAX 件までにする
  let shown = 0, rest = 0;
  shareDays(item).forEach((g) => {
    g.slots.forEach((s) => {
      if (shown >= SHARE_PLAN_MAX) { rest += 1; return; }
      const tail = s.text ? `　${s.text}` : '';
      lines.push(`・${shareDateJP(g.date)} ${shareTimeJP(s.time)}${tail}`);
      shown += 1;
    });
  });
  if (rest > 0) lines.push(`…ほか${rest}枠（期間をしぼるとこの一覧に載せられます）`);
  lines.push('');
  if (item.event_url) { lines.push('公演の詳細'); lines.push(item.event_url); lines.push(''); }
  if (item.tickets_url) { lines.push('予約ページ'); lines.push(item.tickets_url); }
  return lines.join('\n').trim();
}

// 1人あたり／合計の行
function shareMoneyLine(st) {
  const people = parseInt(st.people, 10);
  const amount = parseInt(st.amount, 10);
  if (!people || people < 1) return '';
  if (!amount || amount <= 0) return `${people}人で参加`;

  let each, total, rem = 0;
  if (st.mode === 'total') {
    total = amount;
    each = Math.floor(total / people);
    rem = total - each * people;
  } else {
    each = amount;
    total = each * people;
  }
  let s = `${people}人 / 1人あたり ${shareYen(each)}（合計 ${shareYen(total)}`;
  s += rem > 0 ? ` / 端数${shareYen(rem)}は幹事もち）` : '）';
  return s;
}

// チケットを取った後の確定連絡の文面
function shareBuildFixText(st) {
  const item = st.item;
  const slot = st.slots[st.slotIdx] || st.slots[0];
  const lines = [];
  lines.push(`【確定】${item.event_name}`);
  lines.push('');

  // 日時行（LINEカレンダーに拾わせたいので漢字表記・絶対時刻で書く）
  const open = shareTimeJP(slot.time);
  const meet = parseInt(st.meet, 10);
  let timeLine;
  if (meet > 0) {
    const inner = item.duration_min
      ? `${open} 開演 / ${item.duration_min}分`
      : `${open} 開演`;
    timeLine = `${shareDateJP(slot.date)} ${shareTimeJP(shareShiftTime(slot.time, -meet))} 集合（${inner}）`;
  } else {
    timeLine = `${shareDateJP(slot.date)} ${open} 開演` +
      (item.duration_min ? `（${item.duration_min}分）` : '');
  }
  lines.push(timeLine);
  lines.push(SHARE_PLACE);
  lines.push('');

  const money = shareMoneyLine(st);
  if (money) lines.push(money);
  if (st.ref && st.ref.trim()) lines.push(`予約番号 ${st.ref.trim()}`);
  if (money || st.ref) lines.push('');

  lines.push('↑日付をタップするとカレンダーに登録できます');
  if (item.event_url) { lines.push(''); lines.push('公演の詳細'); lines.push(item.event_url); }
  return lines.join('\n').trim();
}

function shareCurrentText() {
  if (!_shareState) return '';
  return _shareState.tab === 'fix'
    ? shareBuildFixText(_shareState)
    : shareBuildPlanText(_shareState.item);
}

// ── 共有シート（モーダル）───────────────────────────────

function openShareSheet(item) {
  const slots = [];
  shareDays(item).forEach((g) => {
    g.slots.forEach((s) => slots.push({ date: g.date, time: s.time, text: s.text || '' }));
  });
  if (slots.length === 0) return;

  const saved = shareLoadMoney(item.event_name) || {};
  _shareState = {
    item,
    slots,
    tab: slots.length === 1 ? 'fix' : 'plan',
    slotIdx: 0,
    people: saved.people || (typeof S !== 'undefined' ? S.groupSize : 4),
    mode: saved.mode || 'total',
    amount: saved.amount || '',
    meet: shareMeetBefore(),
    ref: '',
  };

  const st = _shareState;
  const slotOpts = slots.map((s, i) =>
    `<option value="${i}">${esc(shareDateJP(s.date))} ${esc(shareTimeJP(s.time))}</option>`).join('');
  const hint = sharePriceHint(item);
  const hintHTML = hint
    ? `<button type="button" class="share-hint" id="sharePriceHint">公式の目安 ${esc(item.price_text)}（タップで入力）</button>`
    : '<div class="muted">金額は実際に払った額を入れてください（次回も覚えます）</div>';

  el('modalRoot').innerHTML =
    '<div class="modal-backdrop" id="shareBackdrop"><div class="modal share-modal">' +
    '<div class="modal-head">LINEで送る<button class="x" id="shareClose">&times;</button></div>' +
    '<div class="share-body">' +

    '<div class="segmented share-tabs" id="shareTabs">' +
    `<button type="button" data-tab="plan"${st.tab === 'plan' ? ' class="on"' : ''}>候補として相談</button>` +
    `<button type="button" data-tab="fix"${st.tab === 'fix' ? ' class="on"' : ''}>確定の連絡</button>` +
    '</div>' +

    `<div class="share-fields" id="shareFields"${st.tab === 'fix' ? '' : ' hidden'}>` +
      (slots.length > 1
        ? `<label class="share-field"><span>どの枠にした？</span><select id="shareSlotSel">${slotOpts}</select></label>`
        : '') +
      '<div class="share-row">' +
      `<label class="share-field"><span>行く人数</span>` +
      `<input type="number" id="sharePeople" inputmode="numeric" min="1" max="30" value="${esc(st.people)}"></label>` +
      `<label class="share-field"><span>集合（開演の何分前）</span>` +
      `<input type="number" id="shareMeet" inputmode="numeric" min="0" max="120" step="5" value="${esc(st.meet)}"></label>` +
      '</div>' +
      '<div class="share-field"><span>チケット代</span>' +
      '<div class="segmented" id="shareMoneyMode">' +
      `<button type="button" data-mode="total"${st.mode === 'total' ? ' class="on"' : ''}>合計</button>` +
      `<button type="button" data-mode="each"${st.mode === 'each' ? ' class="on"' : ''}>1人あたり</button>` +
      '</div>' +
      `<input type="number" id="shareAmount" inputmode="numeric" min="0" step="100" placeholder="例 14800" value="${esc(st.amount)}">` +
      hintHTML +
      '</div>' +
      '<label class="share-field"><span>予約番号（任意）</span>' +
      '<input type="text" id="shareRef" placeholder="あれば入力。URLには入りません"></label>' +
    '</div>' +

    '<textarea id="shareText" class="share-text" rows="12" spellcheck="false"></textarea>' +
    '<div class="foot-note">送る前に自由に書き換えられます。上の設定を変えると書き直されます。</div>' +

    '<div class="share-actions">' +
    '<button type="button" class="btn btn-primary full" id="shareCopyOpen">' + SHARE_ICON + 'コピーしてLINEを開く</button>' +
    '<div class="share-actions-sub">' +
    '<button type="button" class="btn" id="shareCopy">コピーだけ</button>' +
    '<button type="button" class="btn" id="shareSend">そのまま送る</button>' +
    '</div>' +
    '<div class="foot-note share-why">LINEは<b>入力欄に貼り付けてから送る</b>と日付が青いリンクになり、' +
    'タップでカレンダーに登録できます。「そのまま送る」（共有シート経由）だと入力欄を通らないため青くなりません。</div>' +
    '</div>' +

    '</div></div></div>';

  shareWireSheet();
  shareRefreshText();
}

function shareCloseSheet() {
  el('modalRoot').innerHTML = '';
  _shareState = null;
}

function shareRefreshText() {
  const ta = el('shareText');
  if (ta) ta.value = shareCurrentText();
}

function shareWireSheet() {
  const st = _shareState;
  el('shareClose').onclick = shareCloseSheet;
  el('shareBackdrop').onclick = (e) => { if (e.target.id === 'shareBackdrop') shareCloseSheet(); };

  // タブ切り替え
  el('shareTabs').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      st.tab = b.getAttribute('data-tab');
      el('shareTabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      el('shareFields').hidden = st.tab !== 'fix';
      shareRefreshText();
    };
  });

  const slotSel = el('shareSlotSel');
  if (slotSel) slotSel.onchange = () => { st.slotIdx = parseInt(slotSel.value, 10) || 0; shareRefreshText(); };

  const people = el('sharePeople');
  people.oninput = () => { st.people = people.value; shareRememberMoney(); shareRefreshText(); };

  const meet = el('shareMeet');
  meet.oninput = () => {
    st.meet = meet.value;
    saveSetting(SHARE_LS.meetBefore, meet.value);
    shareRefreshText();
  };

  const amount = el('shareAmount');
  amount.oninput = () => { st.amount = amount.value; shareRememberMoney(); shareRefreshText(); };

  el('shareMoneyMode').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      st.mode = b.getAttribute('data-mode');
      el('shareMoneyMode').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      shareRememberMoney();
      shareRefreshText();
    };
  });

  const ph = el('sharePriceHint');
  if (ph) ph.onclick = () => {
    const v = sharePriceHint(st.item);
    if (!v) return;
    st.mode = 'each';
    st.amount = v;
    amount.value = v;
    el('shareMoneyMode').querySelectorAll('button').forEach((x) => {
      x.classList.toggle('on', x.getAttribute('data-mode') === 'each');
    });
    shareRememberMoney();
    shareRefreshText();
  };

  const ref = el('shareRef');
  ref.oninput = () => { st.ref = ref.value; shareRefreshText(); };

  el('shareCopyOpen').onclick = () => shareCopyAndOpenLine(el('shareText').value);
  el('shareCopy').onclick = () => shareCopyText(el('shareText').value);
  el('shareSend').onclick = () => shareSendText(el('shareText').value);
}

function shareRememberMoney() {
  const st = _shareState;
  if (!st) return;
  shareSaveMoney(st.item.event_name, {
    mode: st.mode,
    amount: st.amount,
    people: parseInt(st.people, 10) || undefined,
  });
}

// ── 送る・コピー ──────────────────────────────────────────

async function shareSendText(text) {
  if (!text) return;
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // ユーザーが共有シートを閉じただけ
    }
  }
  shareOpenLineApp(text);
}

function shareOpenLineApp(text) {
  if (!text) return;
  window.open('https://line.me/R/share?text=' + encodeURIComponent(text), '_blank', 'noopener');
}

async function shareCopyText(text, msg) {
  if (!text) return false;
  const done = msg || 'コピーしました';
  try {
    await navigator.clipboard.writeText(text);
    shareToast(done);
    return true;
  } catch (e) { /* 下のフォールバックへ */ }
  const ta = el('shareText');
  if (ta) {
    ta.focus();
    ta.select();
    try { document.execCommand('copy'); shareToast(done); return true; }
    catch (e2) { /* 下へ */ }
  }
  shareToast('コピーできませんでした。文面を長押しして選択してください');
  return false;
}

function shareIsMobile() {
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
}

// コピーしてからLINEアプリを開く。
// LINEは「入力欄に貼り付けてから送信」したメッセージの日付だけを青いリンクにするため、
// 共有シートで直接送る経路（shareSendText）では日付がリンクにならない。
// だからこちらを主役のボタンにしている。
async function shareCopyAndOpenLine(text) {
  const ok = await shareCopyText(text, 'コピーしました。LINEの入力欄に貼り付けて送ってください');
  if (!ok) return;
  if (!shareIsMobile()) return;           // パソコンではLINEを開かずコピーだけ
  setTimeout(() => { window.location.href = 'line://nv/chat'; }, 400);
}

function shareToast(msg) {
  let t = document.getElementById('shareToast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'shareToast';
    t.className = 'share-toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.remove('on'), 1800);
}

// ── 共有ボタンのクリックを拾う（イベント委譲）──────────────
document.addEventListener('click', (ev) => {
  const btn = ev.target.closest ? ev.target.closest('[data-share-id]') : null;
  if (!btn) return;
  const item = _shareItems[parseInt(btn.getAttribute('data-share-id'), 10)];
  if (!item) return;
  ev.preventDefault();
  openShareSheet(item);
});
