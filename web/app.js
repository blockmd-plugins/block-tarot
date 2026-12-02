import {
  MAJOR_ARCANA,
  arcanaById,
  arcanaName,
  arcanaRoleHint,
  drawThreeSpread,
  formatDeckWhen,
  isEnLocale,
  pickDailyCard,
  tr,
} from './arcana.js';
import {
  renderArcanaGlyphSvg,
  renderCardBackSvg,
  renderCardFrameSvg,
  renderCompassSvg,
  renderCornerFlourishSvg,
  renderFleuronSvg,
  renderIconSvg,
  renderMoonPhaseRingSvg,
  renderMysticEyeSvg,
  renderSlotPlaceholderSvg,
  renderStarChartSvg,
} from './art.js';

const viewBridge = typeof window !== 'undefined' ? window.blockView : null;

if (typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)) {
  document.documentElement.dataset.mac = '';
}

const appState = {
  locale: 'zh',
  room: 'table',
  skinEnabled: true,
  aiReady: false,
  noteCount: 0,
  notice: null,
  table: {
    spread: null,
    dealt: [false, false, false],
    flipped: [false, false, false],
    altIndex: 0,
    aiReading: '',
    readingSource: 'local',
    aiLoading: false,
    shuffling: false,
    dealing: false,
  },
  daily: {
    card: null,
    flipped: false,
    doubtOpen: false,
    doubtSource: 'local',
    aiLoading: false,
  },
  deck: {
    filter: 'all',
    selectedId: null,
    collected: {},
  },
};

let renderSeq = 0;
let drawToken = 0;
let dealTimer;
let noticeTimer;
let doubtToken = 0;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function t(zh, en) {
  return tr(appState.locale, zh, en);
}

function updateNotice() {
  const el = document.getElementById('stage-notice');
  if (!el) return;
  el.hidden = !appState.notice;
  el.dataset.tone = appState.notice?.tone || 'info';
  el.querySelector('[role="status"]').textContent = appState.notice?.text || '';
}

function dismissNotice() {
  clearTimeout(noticeTimer);
  appState.notice = null;
  updateNotice();
}

function showNotice(notice) {
  if (typeof notice?.text !== 'string' || !notice.text.trim()) return;
  clearTimeout(noticeTimer);
  appState.notice = notice;
  updateNotice();
  noticeTimer = setTimeout(dismissNotice, 3500);
}

function cancelDeal() {
  drawToken += 1;
  clearTimeout(dealTimer);
  appState.table.shuffling = false;
  appState.table.dealing = false;
}

function applyBackendState(next) {
  if (!next || typeof next !== 'object') return;
  if (typeof next.locale === 'string' && next.locale) {
    appState.locale = next.locale;
  }
  if (next.room === 'table' || next.room === 'daily' || next.room === 'deck') {
    if (next.room !== appState.room && (appState.table.shuffling || appState.table.dealing)) cancelDeal();
    appState.room = next.room;
  }
  if (typeof next.skinEnabled === 'boolean') {
    appState.skinEnabled = next.skinEnabled;
  }
  if (typeof next.aiReady === 'boolean') {
    appState.aiReady = next.aiReady;
  }
  if (typeof next.noteCount === 'number') {
    appState.noteCount = next.noteCount;
  }
  if (next.table && typeof next.table === 'object') {
    if ('spread' in next.table) appState.table.spread = next.table.spread;
    if (Array.isArray(next.table.dealt)) appState.table.dealt = next.table.dealt.slice(0, 3);
    if (Array.isArray(next.table.flipped)) appState.table.flipped = next.table.flipped.slice(0, 3);
    if (typeof next.table.altIndex === 'number') appState.table.altIndex = next.table.altIndex;
    if (typeof next.table.aiReading === 'string') appState.table.aiReading = next.table.aiReading;
    if (next.table.readingSource === 'ai' || next.table.readingSource === 'local') {
      appState.table.readingSource = next.table.readingSource;
    }
    if (typeof next.table.aiLoading === 'boolean') appState.table.aiLoading = next.table.aiLoading;
  }
  if (next.daily && typeof next.daily === 'object') {
    if ('card' in next.daily) appState.daily.card = next.daily.card;
    if (typeof next.daily.flipped === 'boolean') appState.daily.flipped = next.daily.flipped;
    if (typeof next.daily.doubtOpen === 'boolean') appState.daily.doubtOpen = next.daily.doubtOpen;
    if (next.daily.doubtSource === 'ai' || next.daily.doubtSource === 'local') {
      appState.daily.doubtSource = next.daily.doubtSource;
    }
    if (typeof next.daily.aiLoading === 'boolean') appState.daily.aiLoading = next.daily.aiLoading;
  }
  if (next.deck && typeof next.deck === 'object') {
    if (next.deck.filter === 'all' || next.deck.filter === 'got' || next.deck.filter === 'missing') {
      appState.deck.filter = next.deck.filter;
    }
    if (next.deck.selectedId === null || typeof next.deck.selectedId === 'number') {
      appState.deck.selectedId = next.deck.selectedId;
    }
    if (next.deck.collected && typeof next.deck.collected === 'object') {
      appState.deck.collected = next.deck.collected;
    }
  }
  document.documentElement.lang = isEnLocale(appState.locale) ? 'en' : 'zh-CN';
  showNotice(next.notice);
}

function visibleDeckCards() {
  const { filter, collected } = appState.deck;
  return MAJOR_ARCANA.filter((arc) => {
    if (filter === 'got') return Boolean(collected[arc.id]);
    if (filter === 'missing') return !collected[arc.id];
    return true;
  });
}

function buildOfflineFallbackState() {
  const sampleNotes = [
    { path: 'notes/plan.md', title: t('年度写作计划', 'Annual Writing Plan'), arcanaId: 1, modUnix: Math.floor(Date.now() / 1000) - 3600, size: 420, isEmpty: false, isDirty: false, isActive: true, when: t('今天', 'Today') },
    { path: 'notes/travel.md', title: t('秋夜散步札记', 'Autumn Walk Notes'), arcanaId: 18, modUnix: Math.floor(Date.now() / 1000) - 86400 * 14, size: 680, isEmpty: false, isDirty: false, isActive: false, when: t('2 周前', '2 weeks ago') },
    { path: 'notes/future.md', title: t('给未来的草稿', 'Draft for Later'), arcanaId: 17, modUnix: Math.floor(Date.now() / 1000) - 86400 * 3, size: 12, isEmpty: true, isDirty: false, isActive: false, when: t('尚未动笔', 'Unwritten') },
  ];
  const spread = drawThreeSpread(sampleNotes, sampleNotes[0].path, ['', '', ''], appState.locale);
  const card = pickDailyCard(sampleNotes, undefined, null, null, Date.now(), appState.locale);

  return {
    locale: appState.locale,
    room: appState.room,
    skinEnabled: appState.skinEnabled,
    aiReady: false,
    noteCount: sampleNotes.length,
    notice: null,
    table: {
      spread,
      dealt: [...spread.hasCards],
      flipped: [...spread.hasCards],
      altIndex: 0,
      aiReading: '',
      readingSource: 'local',
      aiLoading: false,
    },
    daily: {
      card,
      flipped: false,
      doubtOpen: false,
      doubtSource: 'local',
      aiLoading: false,
    },
    deck: {
      filter: 'all',
      selectedId: 1,
      collected: {
        1: { arcana_id: 1, note_path: sampleNotes[0].path, note_title: sampleNotes[0].title, drawn_unix: Math.floor(Date.now() / 1000), reversed: false, count: 1, missing: false },
      },
    },
  };
}

async function invokeAction(action, payload = {}, isCurrent = () => true) {
  if (viewBridge && typeof viewBridge.invoke === 'function') {
    let res;
    try {
      res = await viewBridge.invoke(action, payload);
    } catch {
      res = { ok: false, notice: { text: t('操作未完成，请重试', 'Could not complete the action. Try again.'), tone: 'error' } };
    }
    if (isCurrent()) applyBackendState(res);
    return res;
  }

  // Offline preview outside the Block WebView.
  if (action === 'set_room' && payload.room) appState.room = payload.room;
  if (action === 'draw_table' || (action === 'set_room' && payload.room === 'table' && payload.autoDraw)) {
    const { table } = buildOfflineFallbackState();
    applyBackendState({ table });
  }
  if (action === 'flip_table_card' && appState.table.dealt[payload.index]) {
    appState.table.flipped[payload.index] = true;
  }
  if (action === 'ai_read_spread') {
    appState.table.altIndex += 1;
    appState.table.aiLoading = false;
  }
  if (action === 'flip_daily' && appState.daily.card?.hasNote) appState.daily.flipped = true;
  if (action === 'ai_daily_doubt') {
    appState.daily.doubtOpen = appState.daily.flipped && payload.open;
    appState.daily.aiLoading = false;
  }
  if (action === 'select_deck_card' && typeof payload.id === 'number') {
    appState.deck.selectedId = payload.id;
  }
  if (action === 'set_deck_filter' && payload.filter) {
    appState.deck.filter = payload.filter;
    const visible = visibleDeckCards();
    if (!visible.some((arc) => arc.id === appState.deck.selectedId)) {
      appState.deck.selectedId = visible[0]?.id ?? null;
    }
  }
  if (action === 'open_note' || action === 'open_ai_followup') {
    showNotice({ text: t('请在 Block 桌面端打开笔记', 'Open the note in Block desktop'), tone: 'info' });
    return { ok: false };
  }
  return appState;
}

function closeStage() {
  cancelDeal();
  dismissNotice();
  if (viewBridge && typeof viewBridge.close === 'function') {
    viewBridge.close();
  } else {
    render();
  }
}

function renderFleuronDividerHtml(leftBright = false) {
  return `<div class="fleuron-divider ${leftBright ? 'is-left-bright' : ''}">
    <div class="line-left"></div>
    ${renderFleuronSvg({ className: 'fleuron-svg' })}
    <div class="line-right"></div>
  </div>`;
}

function renderCornerFrameHtml() {
  return `<div class="frame-overlay" aria-hidden="true">
    <div class="frame-border-outer"></div>
    <div class="frame-border-inner"></div>
    ${renderCornerFlourishSvg({ className: 'corner-ornament tl' })}
    ${renderCornerFlourishSvg({ className: 'corner-ornament tr' })}
    ${renderCornerFlourishSvg({ className: 'corner-ornament br' })}
    ${renderCornerFlourishSvg({ className: 'corner-ornament bl' })}
  </div>`;
}

function renderAsideHeadingHtml(title, source) {
  return `<div class="aside-header">
    <div class="aside-heading-row">
      <div class="aside-heading">${esc(title)}</div>
      <span class="reading-source">${esc(source === 'ai' ? 'AI' : t('内置', 'Built-in'))}</span>
    </div>
    ${renderFleuronDividerHtml(true)}
  </div>`;
}

function renderTopbarHtml() {
  const rooms = [
    { id: 'table', label: t('牌桌', 'Table') },
    { id: 'daily', label: t('每日一牌', 'Daily') },
    { id: 'deck', label: t('牌册', 'Deck') },
  ];

  return `<header class="tarot-topbar">
    <div class="topbar-left">
      <button type="button" class="chrome-btn" data-action="close-stage" aria-label="${esc(t('回到写作', 'Back to Writing'))}">
        ${renderIconSvg('chevron_left')}
        <span>${esc(t('回到写作', 'Back to Writing'))}</span>
      </button>
    </div>
    <nav class="topbar-nav" aria-label="${esc(t('塔罗房间', 'Tarot Rooms'))}">
      ${rooms
        .map(
          (r) => `<button type="button" class="topbar-tab ${appState.room === r.id ? 'is-active' : ''}" data-action="set-room" data-room="${r.id}">${esc(r.label)}</button>`
        )
        .join('')}
    </nav>
    <div class="topbar-right"></div>
  </header>`;
}

function renderTableDeckActionsHtml(busy) {
  const { noteCount, table } = appState;
  const anyDealt = table.dealt.some(Boolean);
  let drawLabel;
  if (noteCount === 0) drawLabel = t('暂无笔记', 'No Notes Yet');
  else if (table.shuffling) drawLabel = t('洗牌中…', 'Shuffling…');
  else if (table.dealing) drawLabel = t('发牌中…', 'Dealing…');
  else if (noteCount < 3) drawLabel = anyDealt ? t('重新抽牌', 'Draw Again') : t('抽牌', 'Draw Cards');
  else drawLabel = anyDealt ? t('重新抽三张', 'Draw Three Again') : t('抽三张牌', 'Draw Three Cards');

  return `<button type="button" class="gold-btn-primary" data-action="draw-table" ${busy || noteCount === 0 ? 'disabled' : ''}>${esc(drawLabel)}</button>`;
}

function renderTableCardSlotHtml(idx, busy) {
  const spread = appState.table.spread;
  const card = spread?.hasCards?.[idx] ? spread.cards?.[idx] : null;
  const dealt = Boolean(appState.table.dealt[idx] && card?.note);
  const flipped = Boolean(appState.table.flipped[idx]);
  const posFallback = [t('过去', 'Past'), t('现在', 'Present'), t('未来', 'Future')][idx];
  const posLabel = card?.position || posFallback;
  const uid = `tbl-${renderSeq}-${idx}`;

  let cardHtml = '';
  if (dealt) {
    const arc = arcanaById(card.note.arcanaId);
    const label = flipped ? openTableNoteLabel(card.note.title) : t(`翻开${posLabel}牌`, `Reveal ${posLabel} Card`);
    cardHtml = `<div class="card-cast-shadow" aria-hidden="true"></div>
      <button type="button" class="card-flip-btn ${flipped ? 'is-flipped' : ''} ${appState.table.dealing ? 'is-dealing' : ''}"
        style="${appState.table.dealing ? `animation-delay:${idx * 110}ms` : ''}"
        data-action="${flipped ? 'open-note' : 'flip-table-card'}" data-index="${idx}" data-path="${esc(card.note.path)}"
        aria-label="${esc(label)}" ${busy ? 'disabled' : ''}>
        <div class="card-3d-inner">
          <div class="card-face card-face-back">
            ${renderCardBackSvg({ strokeScale: 1.1, idPrefix: `${uid}-back` })}
          </div>
          <div class="card-face card-face-front">
            ${renderCardFrameSvg({ className: 'card-frame-bg', idPrefix: `${uid}-frame` })}
            <div class="card-front-content">
              <div class="card-art-group ${card.reversed ? 'is-reversed' : ''}">
                <div class="card-roman">${esc(arc.num)}</div>
                <div class="card-glyph-wrap">${renderArcanaGlyphSvg(arc.key, { strokeWidth: 1.25, idPrefix: `${uid}-glyph` })}</div>
              </div>
              <div class="card-arcana-name">${esc(arcanaName(arc, appState.locale))}</div>
              ${renderFleuronSvg({ className: 'card-fleuron' })}
              <div class="card-note-title">${esc(card.note.title)}</div>
            </div>
            <div class="card-glint" aria-hidden="true"></div>
          </div>
        </div>
      </button>`;
  }

  const writingBadge =
    idx === 1 && dealt && card.isWriting
      ? `<div class="present-writing-badge">${renderIconSvg('quill')}<span>${esc(t('正在写', 'Writing'))}</span></div>`
      : '';

  const capsule =
    idx !== 1 && dealt && flipped && !busy
      ? `<button type="button" class="card-action-capsule is-secondary"
          data-action="open-note" data-path="${esc(card.note.path)}">${esc(card.actionText)}</button>`
      : '';

  const metaHtml =
    dealt && flipped && card.metaText
      ? `<div class="spread-when-label ${card.reversed ? 'is-reversed' : ''}">${esc(card.metaText)}</div>`
      : '';

  return `<div class="spread-col">
    <div class="spread-slot">
      ${renderSlotPlaceholderSvg({ className: 'slot-placeholder-svg' })}
      ${cardHtml}
      ${writingBadge}
      ${capsule}
    </div>
    <div class="spread-meta">
      <div class="spread-pos-label">${esc(posLabel)}</div>
      ${metaHtml}
    </div>
  </div>`;
}

function openTableNoteLabel(title) {
  return t(`打开《${title}》`, `Open "${title}"`);
}

function renderTableAsideHtml(busy) {
  const { spread, dealt, flipped, aiReading, altIndex, aiLoading, readingSource } = appState.table;
  const dealtCards = spread?.hasCards?.map((hasCard, idx) => hasCard && dealt[idx]) || [];
  const anyDealt = dealtCards.some(Boolean);
  const allOpen = anyDealt && dealtCards.every((hasDealt, idx) => !hasDealt || flipped[idx]);

  if (allOpen && !busy) {
    const lines = spread.lines || [];
    const builtInReading = lines.length ? lines[altIndex % lines.length] : '';
    const lineText = aiReading.trim() || builtInReading;
    const { ctaTitle, ctaPath, ctaKind } = spread;
    const ctaLabel = {
      begin: t(`开始写《${ctaTitle}》`, `Start "${ctaTitle}"`),
      continue: t(`续写《${ctaTitle}》`, `Continue "${ctaTitle}"`),
      open: openTableNoteLabel(ctaTitle),
    }[ctaKind];
    const altLabel = aiLoading ? t('推演中…', 'Reading…') : t('换一种读法', 'Another Angle');

    return `${renderAsideHeadingHtml(t('解读', 'Reading'), readingSource)}
      <p class="reading-text">${esc(lineText)}</p>
      <div class="reading-actions">
        ${ctaLabel && ctaPath ? `<button type="button" class="gold-btn-primary" data-action="open-note" data-path="${esc(ctaPath)}">${esc(ctaLabel)}</button>` : ''}
        <button type="button" class="gold-btn-secondary" data-action="ai-read-spread" ${aiLoading ? 'disabled' : ''}>${esc(altLabel)}</button>
      </div>`;
  }

  let waitLabel = '';
  if (!busy && anyDealt) waitLabel = t('翻开已发出的牌', 'Reveal the dealt cards');
  else if (!busy && appState.noteCount === 0) waitLabel = t('先写一篇笔记即可抽牌', 'Create a note to draw');

  return `<div class="waiting-eye-box">
    ${renderMysticEyeSvg({ className: 'mystic-eye-svg' })}
    ${waitLabel ? `<div class="waiting-label">${esc(waitLabel)}</div>` : ''}
  </div>`;
}

function renderTableRoomHtml(enterTable) {
  const busy = appState.table.shuffling || appState.table.dealing;
  const { noteCount } = appState;
  const noteCountText = t(`${noteCount} 篇笔记`, `${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`);

  const layers = [0, 1, 2, 3, 4, 5]
    .map((k) => {
      const style = `left:${k * 1.2}px;top:${-k * 2}px;`;
      const svg = k === 5 || (appState.table.shuffling && k >= 3)
        ? renderCardBackSvg({ strokeScale: 1.0, idPrefix: `stack-${renderSeq}-${k}` })
        : '';
      return `<div class="deck-layer layer-${k}" style="${style}">${svg}</div>`;
    })
    .join('');

  return `<section class="room-table${enterTable ? ' is-entering' : ''}">
    <aside class="table-sidebar">
      <div class="table-sidebar-head">
        <div class="table-sidebar-title-row">
          <div class="table-sidebar-title">${esc(t('牌堆', 'Deck'))}</div>
          <div class="table-sidebar-count">${esc(noteCountText)}</div>
        </div>
        ${renderFleuronDividerHtml(true)}
      </div>
      <div class="deck-stack-wrap ${appState.table.shuffling ? 'is-shuffling' : ''}">
        <div class="deck-stack-shadow" aria-hidden="true"></div>
        ${renderSlotPlaceholderSvg({ className: 'deck-stack-outline' })}
        ${layers}
      </div>
      <div class="table-deck-actions">
        ${renderTableDeckActionsHtml(busy)}
      </div>
    </aside>
    <main class="table-center">
      ${renderStarChartSvg({ className: 'star-chart-bg' })}
      ${renderCornerFrameHtml()}
      ${renderCompassSvg({ className: 'compass-ornament' })}
      <div class="spread-row">
        ${[0, 1, 2].map((i) => renderTableCardSlotHtml(i, busy)).join('')}
      </div>
    </main>
    <aside class="table-aside">
      <div class="table-aside-scroll">
        ${renderTableAsideHtml(busy)}
      </div>
      <div class="compact-deck-bar">
        ${renderTableDeckActionsHtml(busy)}
      </div>
    </aside>
  </section>`;
}

function dailyQuestions() {
  const questions = appState.daily.card?.doubtQuestions;
  return Array.isArray(questions) ? questions.slice(0, 3) : [];
}

function renderDailyDoubtHtml() {
  const { aiLoading, doubtSource } = appState.daily;
  const { aiReady } = appState;
  const questions = dailyQuestions();
  const numerals = ['I', 'II', 'III'];
  const primaryAction = aiReady ? 'open-ai-followup' : 'copy-daily-doubt';
  const primaryLabel = aiReady ? t('在 AI 中讨论', 'Discuss with AI') : t('复制问题', 'Copy Questions');

  return `<div class="doubt-card">
    ${renderCornerFlourishSvg({ className: 'corner-ornament tl', strokeWidth: 1.2 })}
    ${renderCornerFlourishSvg({ className: 'corner-ornament tr', strokeWidth: 1.2 })}
    ${renderCornerFlourishSvg({ className: 'corner-ornament br', strokeWidth: 1.2 })}
    ${renderCornerFlourishSvg({ className: 'corner-ornament bl', strokeWidth: 1.2 })}
    ${renderAsideHeadingHtml(t('站在反面', "Devil's Advocate"), doubtSource)}
    <div class="doubt-list">
      ${aiLoading
        ? `<div class="doubt-text">${esc(t('正在生成追问…', 'Generating questions…'))}</div>`
        : questions.map((question, index) => `<div class="doubt-item">
            <span class="doubt-num">${numerals[index]}</span>
            <div class="doubt-text">${esc(question)}</div>
          </div>`).join('')}
    </div>
    <div class="doubt-actions">
      <button type="button" class="gold-btn-primary" data-action="${primaryAction}" ${aiLoading || questions.length === 0 ? 'disabled' : ''}>${esc(primaryLabel)}</button>
      ${aiReady ? `<button type="button" class="gold-btn-secondary" data-action="refresh-daily-doubt" ${aiLoading ? 'disabled' : ''}>${esc(t('换一组', 'Refresh'))}</button>` : ''}
      <button type="button" class="gold-btn-secondary" data-action="close-daily-doubt">${esc(t('收起', 'Close'))}</button>
    </div>
  </div>`;
}

function openNoteLabel() {
  return t('打开这篇笔记', 'Open This Note');
}

function renderDailyRoomHtml() {
  const dc = appState.daily.card;
  const backdrop = `<div class="moon-ring-wrap" aria-hidden="true">
    ${renderMoonPhaseRingSvg({ className: 'moon-ring-svg' })}
  </div>${renderCornerFrameHtml()}`;
  const dateHeader = dc?.dateDisplay ? `<div class="daily-date-header">
    <div class="daily-date-ornament" aria-hidden="true"><span class="bar"></span><span class="diamond"></span></div>
    <div class="daily-date-text">${esc(dc.dateDisplay)}</div>
    <div class="daily-date-ornament" aria-hidden="true"><span class="diamond"></span><span class="bar"></span></div>
  </div>` : '';

  if (dc?.hasNote === false || !dc?.note?.path) {
    return `<section class="room-daily">
      ${backdrop}
      <div class="daily-grid">
        <div class="daily-center-col daily-empty">
          ${dateHeader}
          <p class="reading-text">${esc(t('先写一篇笔记，再来翻开今日一牌', "Write your first note to reveal today's card"))}</p>
        </div>
      </div>
    </section>`;
  }

  const note = dc.note;
  const arc = arcanaById(note.arcanaId);
  const { flipped, doubtOpen } = appState.daily;
  const uid = `daily-${renderSeq}`;
  const orientLabel = dc.reversed ? t('逆位', 'Reversed') : t('正位', 'Upright');

  const ctaHtml = flipped
    ? `<div class="daily-bottom-meta">
        <div class="daily-last-opened">${esc(dc.lastOpened || '')}</div>
        <div class="daily-cta-row">
          <button type="button" class="${dc.reversed ? 'gold-btn-secondary' : 'gold-btn-primary'}"
            data-action="open-note" data-path="${esc(note.path)}">${esc(t('读它', 'Read It'))}</button>
          <button type="button" class="${dc.reversed ? 'gold-btn-primary' : 'gold-btn-secondary'}"
            data-action="toggle-daily-doubt">${esc(t('质疑它', 'Challenge It'))}</button>
        </div>
      </div>`
    : '<div class="daily-bottom-meta" style="visibility:hidden;"></div>';

  return `<section class="room-daily">
    ${backdrop}
    <div class="daily-grid">
      <div class="daily-spacer"></div>
      <div class="daily-center-col">
        ${dateHeader}
        <div class="daily-card-stage">
          ${flipped ? '' : '<div class="daily-halo" aria-hidden="true"></div>'}
          <button type="button" class="daily-card-btn ${flipped ? 'is-flipped' : ''}"
            data-action="${flipped ? 'open-note' : 'flip-daily'}" data-path="${esc(note.path)}"
            aria-label="${esc(flipped ? openNoteLabel() : t('翻开今日之牌', "Reveal today's card"))}">
            <div class="card-3d-inner">
              <div class="card-face card-face-back">
                ${renderCardBackSvg({ strokeScale: 1.3, idPrefix: `${uid}-back` })}
              </div>
              <div class="card-face card-face-front">
                ${renderCardFrameSvg({ className: 'card-frame-bg', idPrefix: `${uid}-frame` })}
                <div class="daily-front-inner">
                  <div class="daily-art-group ${dc.reversed ? 'is-reversed' : ''}">
                    <div class="daily-roman">${esc(arc.num)}</div>
                    <div class="card-glyph-wrap">${renderArcanaGlyphSvg(arc.key, { strokeWidth: 1.5, idPrefix: `${uid}-glyph` })}</div>
                  </div>
                  <div class="daily-arcana-name">${esc(arcanaName(arc, appState.locale))}</div>
                  ${renderFleuronSvg({ className: 'daily-fleuron' })}
                  <div class="daily-note-title">${esc(note.title)}</div>
                  <p class="daily-excerpt">${esc(dc.excerpt || '')}</p>
                  <div class="daily-orient-pill ${dc.reversed ? 'is-reversed' : ''}">${esc(orientLabel)}</div>
                </div>
                <div class="card-glint" aria-hidden="true"></div>
              </div>
            </div>
          </button>
        </div>
        ${ctaHtml}
      </div>
      <div class="daily-doubt-slot">${flipped && doubtOpen ? renderDailyDoubtHtml() : ''}</div>
    </div>
  </section>`;
}

function renderDeckRoomHtml() {
  const { collected, filter, selectedId } = appState.deck;
  const collectedCount = MAJOR_ARCANA.filter((arc) => collected[arc.id]).length;
  const visible = visibleDeckCards();
  const selected = visible.find((arc) => arc.id === selectedId);

  let emptyLabel = t('选择一张牌查看详情', 'Select a card to see its details');
  if (visible.length === 0) {
    emptyLabel = filter === 'missing'
      ? t('已集齐全部 22 张大阿卡纳。', 'All 22 Major Arcana collected.')
      : t('还没有收集到牌，去牌桌抽牌吧。', 'No cards collected yet. Draw at the Table to get started.');
  }

  const filterOpts = [
    { id: 'all', label: t('全部', 'All') },
    { id: 'got', label: t('已收集', 'Collected') },
    { id: 'missing', label: t('未收集', 'Missing') },
  ];

  const gridContent =
    visible.length === 0
      ? ''
      : `<div class="deck-grid">
          ${visible
            .map((arc) => {
              const entry = collected[arc.id];
              const got = Boolean(entry);
              const name = arcanaName(arc, appState.locale);
              const caption = got && entry.note_title ? entry.note_title : `${arc.num} · ${name}`;
              const uid = `deck-grid-${renderSeq}-${arc.id}`;
              return `<button type="button" class="deck-card-btn ${selectedId === arc.id ? 'is-selected' : ''}" data-action="select-deck-card" data-id="${arc.id}" aria-label="${esc(`${arc.num} ${name}`)}">
                <div class="deck-thumb ${got ? 'is-got' : ''}">
                  ${
                    got
                      ? `${renderCardFrameSvg({ className: 'card-frame-bg', idPrefix: `${uid}-f` })}
                        <div class="deck-thumb-face">
                          <div class="deck-thumb-num">${esc(arc.num)}</div>
                          <div class="card-glyph-wrap">${renderArcanaGlyphSvg(arc.key, { strokeWidth: 1.0, idPrefix: `${uid}-g` })}</div>
                          <div class="deck-thumb-name">${esc(name)}</div>
                        </div>`
                      : `<div class="deck-thumb-back-dim">${renderCardBackSvg({ strokeScale: 0.85, idPrefix: `${uid}-b` })}</div>`
                  }
                </div>
                <div class="deck-caption ${got ? 'is-got' : ''}">${esc(caption)}</div>
              </button>`;
            })
            .join('')}
        </div>`;

  return `<section class="room-deck">
    <div class="deck-gallery" id="deck-gallery-scroll">
      <div class="deck-header-row">
        <div class="deck-progress-block">
          <div class="deck-title-line">
            <div class="deck-title">${esc(t('牌册', 'The Deck'))}</div>
            <div class="deck-count-wrap">
              <span>${esc(t('已收集 ', 'Collected '))}</span>
              <span class="deck-count-num">${collectedCount}</span>
              <span>/ 22</span>
            </div>
          </div>
          <div class="deck-ticks" aria-hidden="true">
            ${MAJOR_ARCANA.map((a) => `<div class="deck-tick ${collected[a.id] ? 'is-got' : ''}"></div>`).join('')}
          </div>
        </div>
        <div class="deck-filter-group" role="group" aria-label="${esc(t('筛选', 'Filter'))}">
          ${filterOpts
            .map(
              (o) => `<button type="button" class="deck-filter-btn ${filter === o.id ? 'is-active' : ''}" data-action="set-deck-filter" data-filter="${o.id}">${esc(o.label)}</button>`
            )
            .join('')}
        </div>
      </div>
      ${gridContent}
    </div>
    <aside class="deck-detail-aside">
      ${selected ? renderDeckDetailHtml(selected, collected[selected.id]) : `<p class="deck-empty">${esc(emptyLabel)}</p>`}
    </aside>
  </section>`;
}

function renderDeckDetailHtml(arc, entry) {
  const name = arcanaName(arc, appState.locale);
  const uid = `deck-detail-${renderSeq}-${arc.id}`;
  const role = arcanaRoleHint(arc, Boolean(entry?.reversed), appState.locale);
  const status = entry?.missing
    ? t('原笔记已移除', 'Original note removed')
    : formatDeckWhen(entry?.drawn_unix, entry?.reversed, Date.now(), appState.locale);
  const cta = entry && !entry.missing
    ? `<button type="button" class="gold-btn-primary deck-detail-cta" data-action="open-note" data-path="${esc(entry.note_path || '')}" ${entry.note_path ? '' : 'disabled'}>${esc(openNoteLabel())}</button>`
    : `<button type="button" class="${entry ? 'gold-btn-primary' : 'gold-btn-secondary'} deck-detail-cta" data-action="go-table-draw">${esc(t('去牌桌抽牌', 'Draw at the Table'))}</button>`;

  return `<div class="deck-detail-card ${entry ? 'is-got' : 'is-missing'}">
    ${entry
      ? `${renderCardFrameSvg({ className: 'card-frame-bg', idPrefix: `${uid}-f` })}
        <div class="deck-detail-face">
          <div class="deck-detail-roman">${esc(arc.num)}</div>
          <div class="card-glyph-wrap">${renderArcanaGlyphSvg(arc.key, { strokeWidth: 1.35, idPrefix: `${uid}-g` })}</div>
          <div class="deck-detail-arcana">${esc(name)}</div>
          ${renderFleuronSvg({ className: 'card-fleuron' })}
          <div class="deck-detail-title">${esc(entry.note_title || name)}</div>
        </div>`
      : renderCardBackSvg({ strokeScale: 1.2, idPrefix: `${uid}-b` })}
  </div>
  <div class="deck-detail-meta">
    <div class="deck-detail-header">
      <div class="deck-detail-name-row">
        <span class="deck-detail-num-gold">${esc(arc.num)}</span>
        <span class="deck-detail-name-gold">${esc(name)}</span>
      </div>
      ${renderFleuronDividerHtml(false)}
    </div>
    <p class="deck-detail-role">${esc(role)}</p>
    ${entry ? `<div class="deck-detail-note-name">${esc(entry.note_title || '')}</div>
      <div class="deck-detail-when ${entry.reversed && !entry.missing ? 'is-reversed' : ''}">${esc(status)}</div>` : ''}
    ${cta}
  </div>`;
}

function render({ enterTable = false } = {}) {
  const root = document.getElementById('app');
  if (!root) return;
  const deckEl = document.getElementById('deck-gallery-scroll');
  const prevDeckScroll = deckEl ? deckEl.scrollTop : 0;

  renderSeq += 1;
  let roomHtml = '';
  if (appState.room === 'daily') roomHtml = renderDailyRoomHtml();
  else if (appState.room === 'deck') roomHtml = renderDeckRoomHtml();
  else roomHtml = renderTableRoomHtml(enterTable);

  root.innerHTML = `${renderTopbarHtml()}
    <div class="stage-notice" id="stage-notice" hidden>
      <span role="status"></span>
      <button type="button" class="chrome-btn" data-action="dismiss-notice" aria-label="${esc(t('关闭提示', 'Dismiss Notice'))}">${renderIconSvg('close')}</button>
    </div>
    <div class="stage-body">${roomHtml}</div>`;
  updateNotice();

  if (appState.room === 'deck' && prevDeckScroll > 0) {
    const nextDeckEl = document.getElementById('deck-gallery-scroll');
    if (nextDeckEl) nextDeckEl.scrollTop = prevDeckScroll;
  }
}

function animateDeal(token) {
  appState.table.dealing = appState.table.dealt.some(Boolean);
  if (!appState.table.dealing) return;

  dealTimer = setTimeout(() => {
    if (token !== drawToken) return;
    appState.table.dealing = false;
    render();
  }, 900);
}

function drawTable() {
  if (appState.noteCount === 0) return;
  cancelDeal();
  const token = drawToken;
  const isCurrent = () => token === drawToken;
  appState.table.shuffling = true;
  appState.table.aiLoading = false;
  render();

  dealTimer = setTimeout(async () => {
    if (!isCurrent()) return;
    const result = await invokeAction('draw_table', {}, isCurrent);
    if (!isCurrent()) return;
    appState.table.shuffling = false;
    if (result?.ok !== false) animateDeal(token);
    render();
  }, 760);
}

async function changeRoom(room, autoDraw) {
  cancelDeal();
  const token = drawToken;
  const isCurrent = () => token === drawToken;
  const result = await invokeAction('set_room', autoDraw ? { room, autoDraw: true } : { room }, isCurrent);
  if (!isCurrent()) return;
  const enterTable = autoDraw && result?.ok !== false && appState.room === 'table';
  if (enterTable) animateDeal(token);
  render({ enterTable });
}

async function flipCard(el) {
  const daily = el.dataset.action === 'flip-daily';
  const index = Number(el.dataset.index);
  const isFlipped = daily ? appState.daily.flipped : appState.table.flipped[index];
  if (isFlipped || (!daily && (appState.table.shuffling || appState.table.dealing))) return;

  const token = drawToken;
  const isCurrent = () => token === drawToken;
  el.disabled = true;
  if (daily) await invokeAction('flip_daily', { flipped: true }, isCurrent);
  else await invokeAction('flip_table_card', { index, flipped: true }, isCurrent);
  if (!isCurrent()) return;

  const flipped = daily ? appState.daily.flipped : appState.table.flipped[index];
  const note = daily ? appState.daily.card?.note : appState.table.spread?.cards?.[index]?.note;
  if (!el.isConnected || !flipped || !note?.path) {
    render();
    return;
  }

  el.classList.add('is-flipped');
  el.dataset.action = 'open-note';
  el.dataset.path = note.path;
  el.setAttribute('aria-label', daily ? openNoteLabel() : openTableNoteLabel(note.title));
  el.disabled = false;
  setTimeout(() => {
    if (el.isConnected && isCurrent()) render();
  }, daily ? 880 : 760);
}

async function setDailyDoubt(open, refresh) {
  const token = ++doubtToken;
  const roomToken = drawToken;
  const isCurrent = () => token === doubtToken && roomToken === drawToken;
  appState.daily.doubtOpen = open;
  appState.daily.aiLoading = open && appState.aiReady && (refresh || appState.daily.doubtSource !== 'ai');
  render();

  const result = await invokeAction('ai_daily_doubt', refresh ? { open, refresh: true } : { open }, isCurrent);
  if (!isCurrent()) return;
  if (typeof result?.daily?.aiLoading !== 'boolean') appState.daily.aiLoading = false;
  render();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const focused = document.activeElement;
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.tabIndex = -1;
    field.style.cssText = 'position:fixed;opacity:0;pointer-events:none;user-select:text;';
    document.body.appendChild(field);
    try {
      field.focus({ preventScroll: true });
      field.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      focused?.focus({ preventScroll: true });
    }
  }
}

async function openInBlock(action, payload) {
  const result = await invokeAction(action, payload);
  if (result?.ok === false) {
    render();
  } else {
    cancelDeal();
    dismissNotice();
  }
}

async function handleAction(el) {
  const action = el.dataset.action;
  if (!action) return;

  if (action === 'close-stage') {
    closeStage();
    return;
  }
  if (action === 'dismiss-notice') {
    dismissNotice();
    return;
  }
  if (action === 'set-room' || action === 'go-table-draw') {
    const autoDraw = action === 'go-table-draw';
    if (autoDraw) el.disabled = true;
    await changeRoom(autoDraw ? 'table' : el.dataset.room || 'table', autoDraw);
    return;
  }
  if (action === 'draw-table') {
    drawTable();
    return;
  }
  if (action === 'flip-table-card' || action === 'flip-daily') {
    await flipCard(el);
    return;
  }
  if (action === 'ai-read-spread') {
    const token = drawToken;
    const isCurrent = () => token === drawToken;
    appState.table.aiLoading = true;
    render();
    const result = await invokeAction('ai_read_spread', {}, isCurrent);
    if (isCurrent()) {
      if (typeof result?.table?.aiLoading !== 'boolean') appState.table.aiLoading = false;
      render();
    }
    return;
  }
  if (action === 'open-note') {
    if (el.dataset.path) await openInBlock('open_note', { path: el.dataset.path, closeStage: true });
    return;
  }
  if (action === 'toggle-daily-doubt' || action === 'close-daily-doubt' || action === 'refresh-daily-doubt') {
    const refresh = action === 'refresh-daily-doubt';
    const open = refresh || (action === 'toggle-daily-doubt' && !appState.daily.doubtOpen);
    await setDailyDoubt(open, refresh);
    return;
  }
  if (action === 'copy-daily-doubt') {
    const questions = dailyQuestions();
    if (questions.length === 0) return;
    const copied = await copyText(questions.join('\n'));
    showNotice(copied
      ? { text: t(`已复制 ${questions.length} 个追问`, `Copied ${questions.length} questions`), tone: 'success' }
      : { text: t('复制失败，请重试', 'Could not copy the questions. Try again.'), tone: 'error' });
    return;
  }
  if (action === 'open-ai-followup') {
    const note = appState.daily.card?.note;
    if (appState.aiReady && note?.path) {
      await openInBlock('open_ai_followup', { path: note.path, title: note.title, questions: dailyQuestions() });
    }
    return;
  }
  if (action === 'select-deck-card' || action === 'set-deck-filter') {
    const token = drawToken;
    const isCurrent = () => token === drawToken;
    if (action === 'select-deck-card') {
      await invokeAction('select_deck_card', { id: Number(el.dataset.id) }, isCurrent);
    } else {
      await invokeAction('set_deck_filter', { filter: el.dataset.filter || 'all' }, isCurrent);
    }
    if (isCurrent()) render();
  }
}

document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target.closest('[data-action]') : null;
  if (target && !target.hasAttribute('disabled')) {
    void handleAction(target);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeStage();
  }
});

window.addEventListener('pagehide', cancelDeal);

function hasRoomState(state) {
  return Boolean(state?.table || state?.daily || state?.deck);
}

async function bootstrap() {
  let receivedRoomState = false;
  let localeEvent = 0;
  if (viewBridge && typeof viewBridge.onEvent === 'function') {
    viewBridge.onEvent(async (evt) => {
      if (!evt || typeof evt !== 'object') return;
      const payload = evt.payload && typeof evt.payload === 'object' ? evt.payload : evt;
      const complete = hasRoomState(payload);
      if (typeof payload.locale === 'string' && payload.locale) {
        const token = ++localeEvent;
        if (!complete && payload.locale !== appState.locale) {
          const roomToken = drawToken;
          const isCurrent = () => token === localeEvent && roomToken === drawToken;
          const fresh = await invokeAction('get_state', {}, isCurrent);
          if (isCurrent()) {
            receivedRoomState ||= hasRoomState(fresh);
            render();
          }
          return;
        }
      }
      receivedRoomState ||= complete;
      applyBackendState(payload);
      render();
    });
  }

  let init = null;
  if (viewBridge && typeof viewBridge.getInitState === 'function') {
    try {
      init = await viewBridge.getInitState();
    } catch {
      init = null;
    }
  }
  if (receivedRoomState) return;
  if (!hasRoomState(init) && viewBridge && typeof viewBridge.invoke === 'function') {
    try {
      init = await viewBridge.invoke('get_state', {});
    } catch {
      init = null;
    }
  }
  if (receivedRoomState) return;
  applyBackendState(hasRoomState(init) ? init : buildOfflineFallbackState());
  render();
}

void bootstrap();
