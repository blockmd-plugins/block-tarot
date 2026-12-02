import { serve, callHost } from '/runtime/block-sdk.js';
import {
  MAJOR_ARCANA,
  SPREAD_ANGLES,
  arcanaById,
  arcanaName,
  buildDeckNotes,
  buildDoubtQuestions,
  buildSpreadReadings,
  cleanNotePath,
  drawThreeSpread,
  isEnLocale,
  localDateKey,
  pickDailyCard,
  tr,
} from './arcana.js';

const STORAGE_KEY = 'tarot_store';
const LEGACY_PREF_KEY = 'tarot_pref';
const SKIN_ID = 'midnight-copperplate';
const STAGE_ID = 'tarot-stage';
const TITLEBAR_BUTTON_ID = 'tarot-toggle';
const SETTINGS_PAGE_SURFACE = 'settings_page';

const ROOM_LABELS = {
  table: ['塔罗牌桌', 'Tarot Table'],
  daily: ['每日一牌', 'Daily Card'],
  deck: ['牌册', 'Arcana Deck'],
};
const ROOM_COMMANDS = new Map([
  ['open_table', 'table'],
  ['open_daily', 'daily'],
  ['open_deck', 'deck'],
]);

function createState() {
  return {
    locale: 'zh',
    notebookRoot: '',
    metricTone: false,
    skinEnabled: false,
    activePath: '',
    notes: [],
    notesByPath: new Map(),
    notesSynced: false,
    noteTextCache: new Map(),
    room: 'table',
    store: { skin_enabled: false, notebooks: Object.create(null) },
    table: {
      spread: null,
      dealt: [false, false, false],
      flipped: [false, false, false],
      altIndex: 0,
      aiReading: '',
      readingSource: 'local',
      prevPaths: ['', '', ''],
    },
    daily: {
      card: null,
      flipped: false,
      doubtOpen: false,
      doubtSource: 'local',
      replacementPending: false,
    },
    deck: { filter: 'all', selectedId: 0 },
  };
}

let state = createState();

function t(zh, en) {
  return tr(state.locale, zh, en);
}

function localeKey() {
  return isEnLocale(state.locale) ? 'en' : 'zh';
}

function localizeError(msg) {
  const text = String(msg || '').trim();
  if (isEnLocale(state.locale) && /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe10-\ufe1f\ufe30-\ufe4f\uff00-\uffef]/.test(text)) {
    return 'Operation failed';
  }
  return text || t('操作失败', 'Operation failed');
}

function safeCallHost(method, params = {}) {
  try {
    const result = callHost(method, params);
    return { ok: result?.ok !== false, result };
  } catch {
    return { ok: false };
  }
}

function normalizeNotePath(path) {
  const clean = cleanNotePath(path);
  const root = state.notebookRoot;
  if (!root) return clean;
  const prefix = root.endsWith('/') ? root : `${root}/`;
  return clean.startsWith(prefix) ? clean.slice(prefix.length) : clean;
}

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function currentNotebookBucket() {
  const key = state.notebookRoot || 'default';
  if (!state.store.notebooks[key]) {
    state.store.notebooks[key] = { collected: {}, daily: {}, note_arcana: {} };
  }
  return state.store.notebooks[key];
}

function loadStore() {
  const stored = callHost('host.storage.get', { key: STORAGE_KEY });
  if (stored.found && stored.value && typeof stored.value === 'object') {
    const value = stored.value;
    state.store.skin_enabled = Boolean(value.skin_enabled);
    for (const [key, notebook] of Object.entries(asRecord(value.notebooks))) {
      state.store.notebooks[key] = {
        collected: asRecord(notebook?.collected),
        daily: asRecord(notebook?.daily),
        note_arcana: asRecord(notebook?.note_arcana),
      };
    }
    const key = state.notebookRoot || 'default';
    if (!state.store.notebooks[key] && ['collected', 'daily', 'note_arcana'].some((field) => Object.hasOwn(value, field))) {
      state.store.notebooks[key] = {
        collected: asRecord(value.collected),
        daily: asRecord(value.daily),
        note_arcana: asRecord(value.note_arcana),
      };
      saveStore();
    }
    return true;
  }
  const legacy = callHost('host.storage.get', { key: LEGACY_PREF_KEY });
  if (legacy.found && legacy.value && typeof legacy.value === 'object') {
    state.store.skin_enabled = Boolean(legacy.value.enabled);
    return true;
  }
  return false;
}

function saveStore() {
  callHost('host.storage.set', { key: STORAGE_KEY, value: state.store });
}

function pickInitialDeckSelection() {
  const { collected } = currentNotebookBucket();
  let newestId = 0;
  let newestTime = -Infinity;
  for (const { id } of MAJOR_ARCANA) {
    const entry = collected[id];
    if (!entry) continue;
    const drawn = Number(entry.drawn_unix) || 0;
    if (drawn > newestTime) {
      newestTime = drawn;
      newestId = id;
    }
  }
  return newestId;
}

function ensureDeckSelectionValid() {
  const { collected } = currentNotebookBucket();
  const { filter, selectedId } = state.deck;
  const visible = MAJOR_ARCANA.filter(({ id }) => {
    if (filter === 'got') return Boolean(collected[id]);
    if (filter === 'missing') return !collected[id];
    return true;
  });
  if (visible.some(({ id }) => id === selectedId)) return;
  const initialId = pickInitialDeckSelection();
  state.deck.selectedId = visible.some(({ id }) => id === initialId) ? initialId : visible[0]?.id ?? null;
}

function readNoteTextCached(path) {
  if (state.noteTextCache.has(path)) return state.noteTextCache.get(path);
  const res = safeCallHost('host.notes.read', { path });
  if (!res.ok || typeof res.result?.content !== 'string') return '';
  state.noteTextCache.set(path, res.result.content);
  return res.result.content;
}

function syncNotes(force = false, eventPath) {
  if (state.notesSynced && !force) return true;
  if (eventPath !== undefined) {
    state.activePath = eventPath;
  } else {
    const active = safeCallHost('host.notes.active');
    if (active.ok && typeof active.result?.path === 'string') {
      state.activePath = normalizeNotePath(active.result.path);
    }
  }
  const list = safeCallHost('host.notes.list');
  if (!list.ok || !Array.isArray(list.result?.notes)) return false;
  const entries = list.result.notes.map((entry) => ({
    ...entry,
    path: normalizeNotePath(entry.path),
    is_markdown: true,
  }));
  state.notes = buildDeckNotes(
    entries,
    state.activePath,
    false,
    currentNotebookBucket().note_arcana,
    readNoteTextCached,
    Date.now(),
    state.locale
  );
  state.notesByPath = new Map(state.notes.map((note) => [note.path, note]));
  state.notesSynced = true;
  return true;
}

function recordCollected(note, reversed = false, preserveLink = false) {
  const bucket = currentNotebookBucket();
  const id = arcanaById(note.arcanaId).id;
  const previous = bucket.collected[id];
  const keepLink = preserveLink && state.notesByPath.has(previous?.note_path);
  const entry = keepLink ? previous : {
    arcana_id: id,
    note_path: note.path,
    drawn_unix: Math.floor(Date.now() / 1000),
    reversed,
  };
  bucket.collected[id] = {
    ...entry,
    note_title: entry.note_path === note.path ? note.title : entry.note_title,
    count: (Number(previous?.count) || 0) + 1,
  };
  bucket.note_arcana[note.path] = id;
}

function syncTitlebarButton() {
  safeCallHost('host.titlebar.set_button', { id: TITLEBAR_BUTTON_ID, active: state.skinEnabled });
}

function refreshSettingsSurface() {
  safeCallHost('host.ui.refresh', { surface: SETTINGS_PAGE_SURFACE });
}

function emitStageEvent(event, payload) {
  safeCallHost('host.stage.emit', { id: STAGE_ID, event, payload });
}

function syncThemeState(enabled) {
  state.skinEnabled = enabled;
  if (state.store.skin_enabled !== enabled) {
    state.store.skin_enabled = enabled;
    saveStore();
  }
  syncTitlebarButton();
  emitStageEvent('theme.changed', { skinEnabled: enabled });
}

function setThemeSkin(enabled) {
  const res = safeCallHost('host.ui.set_theme_skin', { id: SKIN_ID, enabled });
  if (!res.ok) return false;
  const applied = res.result?.enabled;
  if (typeof applied === 'boolean' ? applied !== enabled : res.result?.ok !== true) return false;
  syncThemeState(enabled);
  return true;
}

function skinUnavailable() {
  return t('暂时无法切换午夜铜版皮肤', 'Could not switch the Midnight Copperplate skin');
}

function toggleSkin() {
  const ok = setThemeSkin(!state.skinEnabled);
  let status = skinUnavailable();
  if (ok) {
    status = state.skinEnabled
      ? t('已开启午夜铜版皮肤', 'Midnight Copperplate skin enabled')
      : t('已恢复默认主题', 'Restored default theme');
  }
  return { ok, tone: ok ? 'info' : 'warning', status };
}

function clearSpreadReading() {
  state.table.aiReading = '';
  state.table.readingSource = 'local';
}

function drawSpread(collect) {
  const sp = drawThreeSpread(state.notes, state.activePath, state.table.prevPaths, state.locale);
  state.table.spread = sp;
  state.table.dealt = [...sp.hasCards];
  state.table.flipped = [...sp.hasCards];
  state.table.altIndex = 0;
  clearSpreadReading();
  state.table.prevPaths = sp.cards.map((card) => card.note?.path || '');
  if (collect && sp.hasCards.some(Boolean)) {
    for (const card of sp.cards) {
      if (card.note) recordCollected(card.note, card.reversed);
    }
    saveStore();
  }
}

function refreshSpreadLocale() {
  const sp = state.table.spread;
  if (!sp) return;
  const lostCard = sp.cards.some((card) => card.note && !state.notesByPath.has(card.note.path));
  if (lostCard || (state.notes.length > 0 && !sp.hasCards.some(Boolean))) {
    drawSpread(false);
    return;
  }
  const positions = [t('过去', 'Past'), t('现在', 'Present'), t('未来', 'Future')];
  for (const [i, card] of sp.cards.entries()) {
    card.position = positions[i];
    if (!card.note) continue;
    const note = state.notesByPath.get(card.note.path);
    card.note = note;
    card.isWriting = i === 1 && note.isActive;
    if (i === 1) {
      card.actionText = note.isEmpty ? t('开始写', 'Start Writing') : note.isActive ? t('续写', 'Continue') : t('打开', 'Open');
    } else {
      card.actionText = note.isEmpty ? t('动笔', 'Begin') : t('重读', 'Reread');
    }
    const orientation = card.reversed ? t('逆位', 'Reversed') : t('正位', 'Upright');
    card.metaText = `${note.when} · ${orientation}`;
  }
  const present = sp.cards[1].note;
  sp.ctaTitle = present?.title || '';
  sp.ctaPath = present?.path || '';
  sp.ctaKind = !present ? 'empty' : present.isEmpty ? 'begin' : present.isActive ? 'continue' : 'open';
  sp.lines = buildSpreadReadings(sp, state.locale);
}

function hasThreeQuestions(questions) {
  return Array.isArray(questions) && questions.length === 3 && questions.every((q) => typeof q === 'string' && q.trim());
}

function storeDailyCard() {
  const { card, flipped, doubtSource } = state.daily;
  currentNotebookBucket().daily = {
    date: card.date,
    note_path: card.note.path,
    note_title: card.note.title,
    arcana_id: card.note.arcanaId,
    reversed: card.reversed,
    flipped,
    doubt_questions: [...card.doubtQuestions],
    doubt_locale: localeKey(),
    doubt_source: doubtSource,
  };
}

function ensureDailyInitialized() {
  const today = localDateKey();
  const saved = currentNotebookBucket().daily;
  const previous = state.daily.card;
  const hasCachedQuestions = saved.doubt_locale === localeKey() && hasThreeQuestions(saved.doubt_questions);
  const daily = pickDailyCard(
    state.notes,
    today,
    hasCachedQuestions ? saved : { ...saved, doubt_questions: [] },
    readNoteTextCached,
    Date.now(),
    state.locale
  );
  const sameSavedCard = daily.hasNote && saved.date === today && saved.note_path === daily.note.path;
  const sameOpenCard = previous?.date === today && previous.note?.path === daily.note?.path;
  state.daily.card = daily;
  state.daily.flipped = Boolean(sameSavedCard && saved.flipped);
  state.daily.doubtOpen = state.daily.flipped && sameOpenCard && state.daily.doubtOpen;
  state.daily.doubtSource = sameSavedCard && hasCachedQuestions && saved.doubt_source === 'ai' ? 'ai' : 'local';
  if (previous?.date !== today) state.daily.replacementPending = false;
  if (daily.noteReplaced) {
    state.daily.replacementPending = true;
    storeDailyCard();
    saveStore();
  }
}

function isAiReady() {
  const res = safeCallHost('host.ai.status');
  return Boolean(res.ok && (res.result?.ready || res.result?.enabled || res.result?.available));
}

function buildStagePayload(notice = null) {
  ensureDeckSelectionValid();
  if (!notice && state.daily.replacementPending) {
    notice = { text: t('原今日笔记已移除，已为你换上一篇', 'The original daily note was removed. A new one was picked.'), tone: 'info' };
    state.daily.replacementPending = false;
  }
  const { collected } = currentNotebookBucket();
  const deckEntries = Object.fromEntries(Object.entries(collected).map(([id, entry]) => [id, {
    ...entry,
    missing: Boolean(entry?.note_path && !state.notesByPath.has(entry.note_path)),
  }]));
  return {
    locale: state.locale,
    room: state.room,
    skinEnabled: state.skinEnabled,
    aiReady: isAiReady(),
    noteCount: state.notes.length,
    notice,
    table: {
      spread: state.table.spread,
      dealt: [...state.table.dealt],
      flipped: [...state.table.flipped],
      altIndex: state.table.altIndex,
      aiReading: state.table.aiReading,
      readingSource: state.table.readingSource,
      aiLoading: false,
    },
    daily: {
      card: state.daily.card,
      flipped: state.daily.flipped,
      doubtOpen: state.daily.doubtOpen,
      doubtSource: state.daily.doubtSource,
      aiLoading: false,
    },
    deck: { filter: state.deck.filter, selectedId: state.deck.selectedId, collected: deckEntries },
  };
}

function refreshStageData(autoDraw = false) {
  if (state.room === 'table' && (!state.table.spread || (autoDraw && state.notes.length > 0))) {
    drawSpread(true);
  } else {
    refreshSpreadLocale();
  }
  ensureDailyInitialized();
}

function publishStageState(event) {
  if (state.daily.replacementPending) {
    const stage = safeCallHost('host.stage.state', { id: STAGE_ID });
    if (stage.result?.open === false) return;
  }
  emitStageEvent(event, buildStagePayload());
}

function openStage(room) {
  const previousRoom = state.room;
  state.room = room;
  syncNotes(true);
  refreshStageData();
  const replacementPending = state.daily.replacementPending;
  const payload = buildStagePayload();
  const res = safeCallHost('host.stage.open', { id: STAGE_ID, room, state: payload });
  if (!res.ok || res.result?.ok !== true) {
    state.room = previousRoom;
    state.daily.replacementPending = replacementPending;
    return false;
  }
  emitStageEvent('state.updated', payload);
  return true;
}

function openRoom(room) {
  const ok = openStage(room);
  const [zh, en] = ROOM_LABELS[room];
  const status = ok
    ? t(`已打开${zh}`, `Opened ${en}`)
    : t('暂时无法打开塔罗舞台', 'Could not open the Tarot Stage');
  return { ok, tone: ok ? 'success' : 'warning', status };
}

function buildSettingsPage(status = '') {
  const enabled = state.skinEnabled;
  const { collected, daily } = currentNotebookBucket();
  const count = MAJOR_ARCANA.filter(({ id }) => collected[id]).length;
  const today = localDateKey();
  const dailyDrawn = state.daily.card?.date === today ? state.daily.flipped : daily.date === today && daily.flipped;
  const metrics = [
    { label: t('主题皮肤', 'Theme Skin'), value: enabled ? t('午夜铜版 · 已开启', 'Midnight Copperplate · On') : t('未开启', 'Off') },
    { label: t('大阿卡纳牌册', 'Major Arcana'), value: `${count} / 22` },
    { label: t('今日一牌', 'Daily Card'), value: dailyDrawn ? t('已翻开', 'Revealed') : t('未翻开', 'Unopened') },
  ];
  if (state.metricTone) {
    metrics[0].tone = enabled ? 'accent' : 'neutral';
    metrics[1].tone = count > 0 ? 'accent' : 'neutral';
    metrics[2].tone = dailyDrawn ? 'success' : 'neutral';
  }

  return {
    title: t('塔罗模式', 'Tarot Mode'),
    status,
    cards: [
      {
        id: 'tarot-controls',
        title: t('午夜铜版皮肤与牌桌舞台', 'Midnight Copperplate & Tarot Stage'),
        items: [
          {
            kind: 'switch',
            id: 'tarot_enabled',
            label: t('开启午夜铜版主题皮肤', 'Enable Midnight Copperplate Theme Skin'),
            value: enabled,
          },
          {
            kind: 'actions',
            buttons: [
              { id: 'open_table', label: t('打开牌桌', 'Open Table'), variant: 'primary' },
              { id: 'open_daily', label: t('每日一牌', 'Daily Card'), variant: 'secondary' },
              { id: 'open_deck', label: t('牌册图鉴', 'Arcana Deck'), variant: 'secondary' },
            ],
          },
        ],
      },
      {
        id: 'tarot-overview',
        title: t('牌册与状态', 'Collection & Status'),
        items: [
          { kind: 'metrics', metrics },
          {
            kind: 'kv',
            rows: [
              {
                label: t('视觉覆盖范围', 'Theme Scope'),
                value: t(
                  '羊皮纸编辑区、午夜铜版侧栏、AI 显影卡片与速记小窗',
                  'Parchment paper editor, midnight copperplate chrome, AI card indicator, and Quick Note skin'
                ),
              },
              {
                label: t('快捷返回', 'Quick Return'),
                value: t(
                  '在塔罗舞台按 Esc 即可回到写作光标',
                  'Press Esc in the Tarot Stage to return to your cursor'
                ),
              },
            ],
          },
        ],
      },
    ],
  };
}

function settingsResult(status = '') {
  return {
    page: buildSettingsPage(status),
    values: { tarot_enabled: state.skinEnabled },
  };
}

function updateLocale(locale) {
  if (state.locale !== locale) clearSpreadReading();
  state.locale = locale;
  syncNotes(true, state.notesSynced ? state.activePath : undefined);
  refreshSpreadLocale();
  ensureDailyInitialized();
  refreshSettingsSurface();
}

function completeText(systemPrompt, userPrompt, maxTokens) {
  const res = safeCallHost('host.ai.complete', {
    system_prompt: systemPrompt,
    user_prompt: userPrompt,
    max_tokens: maxTokens,
  });
  return res.ok ? String(res.result?.text || res.result?.content || '').trim() : '';
}

function readSpreadWithAi() {
  syncNotes(true);
  refreshStageData();
  const table = state.table;
  const sp = table.spread;
  const cards = sp?.cards.filter((card, i) => sp.hasCards[i] && table.dealt[i] && card.note) || [];
  if (cards.length === 0) return buildStagePayload();

  const prevReading = table.aiReading || sp.lines[table.altIndex % sp.lines.length] || '';
  table.altIndex += 1;
  clearSpreadReading();
  if (isAiReady()) {
    const angle = SPREAD_ANGLES[table.altIndex % SPREAD_ANGLES.length];
    const system = t(
      '你是克制而敏锐的写作向导。沿指定角度解读已发出的笔记牌，用两句简练的话给出具体的写作启发。',
      'You are a thoughtful writing guide. Use the requested angle to give concrete writing insight about the dealt note cards in two concise sentences.'
    );
    const notes = cards.map((card) => {
      const name = arcanaName(card.note.arcanaId, state.locale);
      const orientation = card.reversed ? t('逆位', 'Reversed') : t('正位', 'Upright');
      return t(`${card.position}：《${card.note.title}》（${name}，${orientation}）`, `${card.position}: "${card.note.title}" (${name}, ${orientation})`);
    }).join('\n');
    const prompt = t(
      `${notes}\n解读角度：${angle.zh}。${angle.promptZh}\n请避免重复上一段解读：\n${prevReading}`,
      `${notes}\nReading angle: ${angle.en}. ${angle.promptEn}\nAvoid repeating the previous reading:\n${prevReading}`
    );
    const text = completeText(system, prompt, 260);
    if (text) {
      table.aiReading = text;
      table.readingSource = 'ai';
      return buildStagePayload();
    }
  }
  return buildStagePayload({ text: t('AI 暂不可用，已切换内置启发', 'AI unavailable — showing built-in reading'), tone: 'warning' });
}

function revealDaily() {
  syncNotes(true);
  ensureDailyInitialized();
  const { card, flipped } = state.daily;
  if (!card?.hasNote || flipped) return buildStagePayload();
  state.daily.flipped = true;
  storeDailyCard();
  recordCollected(card.note, card.reversed);
  saveStore();
  refreshSettingsSurface();
  return buildStagePayload();
}

function showDailyDoubts(payload) {
  syncNotes(true);
  ensureDailyInitialized();
  if (payload.open === false) {
    state.daily.doubtOpen = false;
    return buildStagePayload();
  }
  const { card, flipped, doubtSource } = state.daily;
  if (!flipped || !card?.hasNote) return buildStagePayload();
  state.daily.doubtOpen = true;
  const refresh = payload.refresh === true;
  if (!refresh && doubtSource === 'ai') return buildStagePayload();

  const content = readNoteTextCached(card.note.path);
  let questions = [];
  if (isAiReady()) {
    const system = t(
      '请站在反面，对这篇笔记提出恰好三个简短具体的反问。每行一个问题。',
      "Play devil's advocate. Return exactly three concrete, concise questions about this note, one per line."
    );
    const body = content.slice(0, 1200);
    let prompt = t(`标题：${card.note.title}\n内容：\n${body}`, `Title: ${card.note.title}\nContent:\n${body}`);
    if (refresh) {
      const previous = card.doubtQuestions.join('\n');
      prompt += t(`\n请换个角度，避开上一组问题：\n${previous}`, `\nTake a new angle and avoid these previous questions:\n${previous}`);
    }
    questions = completeText(system, prompt, 300)
      .split('\n')
      .map((line) => line.trim().replace(/^(?:[IVX]{1,3}[.)、]|\d+[.)、]|[-•*])\s*/, '').trim())
      .filter(Boolean);
  }
  const usedAi = hasThreeQuestions(questions);
  card.doubtQuestions = usedAi ? questions : buildDoubtQuestions(card.note, content, state.locale);
  state.daily.doubtSource = usedAi ? 'ai' : 'local';
  storeDailyCard();
  saveStore();
  const notice = refresh && !usedAi
    ? { text: t('AI 暂不可用，已显示内置追问', 'AI unavailable — showing built-in questions'), tone: 'warning' }
    : null;
  return buildStagePayload(notice);
}

function noteMissing() {
  return t('找不到这篇笔记，可能已被移动或删除', 'Note not found — it may have been moved or deleted');
}

function stageFailure(text) {
  syncNotes(true);
  refreshStageData();
  return { ok: false, ...buildStagePayload({ text, tone: 'warning' }) };
}

function openNotebookNote(target) {
  if (!state.notesByPath.has(target)) return false;
  const res = safeCallHost('host.notes.open', { path: target });
  return res.ok && res.result?.ok === true;
}

function openNote(payload) {
  syncNotes(true);
  const target = normalizeNotePath(payload.path);
  if (!openNotebookNote(target)) return stageFailure(noteMissing());
  if (payload.closeStage !== false) safeCallHost('host.stage.close', { id: STAGE_ID });
  return { ok: true, opened: target };
}

function openAiFollowup(payload) {
  if (!isAiReady()) return stageFailure(t('AI 暂不可用，请稍后再试', 'AI is unavailable. Please try again later.'));
  syncNotes(true);
  ensureDailyInitialized();
  const dc = state.daily.card;
  const target = normalizeNotePath(payload.path || dc?.note?.path);
  if (!openNotebookNote(target)) return stageFailure(noteMissing());
  const title = state.notesByPath.get(target).title;
  const questions = hasThreeQuestions(payload.questions) ? payload.questions : dc?.doubtQuestions || [];
  const numbered = questions.map((q, i) => `${i + 1}. ${q}`).join('\n');
  const prompt = t(
    `请站在反面帮我审视《${title}》，围绕这三个反问给出可以写进笔记的补充观点：\n${numbered}`,
    `Play devil's advocate on "${title}". Use these three questions to help me challenge or sharpen my argument:\n${numbered}`
  ).trim();
  const res = safeCallHost('host.ai.open_with_prompt', { prompt, note_path: target });
  if (!res.ok || res.result?.ok !== true) {
    return stageFailure(t('暂时无法打开 AI 讨论，请稍后再试', 'Could not open the AI discussion. Please try again later.'));
  }
  if (payload.closeStage !== false) safeCallHost('host.stage.close', { id: STAGE_ID });
  return { ok: true, prompt, path: target };
}

function handleStageAction(action, payload) {
  switch (action) {
    case 'get_state':
      syncNotes(true);
      refreshStageData();
      return buildStagePayload();
    case 'set_room': {
      if (Object.hasOwn(ROOM_LABELS, payload.room)) state.room = payload.room;
      const autoDraw = payload.autoDraw === true && state.room === 'table';
      const synced = syncNotes(true);
      refreshStageData(synced && autoDraw);
      refreshSettingsSurface();
      return buildStagePayload();
    }
    case 'set_locale':
      if (typeof payload.locale === 'string' && payload.locale) updateLocale(payload.locale);
      return buildStagePayload();
    case 'toggle_skin': {
      const next = typeof payload.enabled === 'boolean' ? payload.enabled : !state.skinEnabled;
      const ok = setThemeSkin(next);
      refreshSettingsSurface();
      return buildStagePayload(ok ? null : { text: skinUnavailable(), tone: 'warning' });
    }
    case 'draw_table': {
      const synced = syncNotes(true);
      if (synced && state.notes.length > 0) drawSpread(true);
      else refreshSpreadLocale();
      ensureDailyInitialized();
      refreshSettingsSurface();
      return buildStagePayload();
    }
    case 'flip_table_card': {
      syncNotes();
      refreshStageData();
      const idx = Number(payload.index);
      if (Number.isInteger(idx) && state.table.dealt[idx]) state.table.flipped[idx] = true;
      return buildStagePayload();
    }
    case 'ai_read_spread':
      return readSpreadWithAi();
    case 'draw_daily':
      syncNotes(true);
      ensureDailyInitialized();
      return buildStagePayload();
    case 'flip_daily':
      return revealDaily();
    case 'ai_daily_doubt':
      return showDailyDoubts(payload);
    case 'open_note':
      return openNote(payload);
    case 'open_ai_followup':
      return openAiFollowup(payload);
    case 'select_deck_card': {
      const id = Number(payload.id);
      if (payload.id != null && Number.isInteger(id) && id >= 0 && id < MAJOR_ARCANA.length) state.deck.selectedId = id;
      return buildStagePayload();
    }
    case 'set_deck_filter':
      if (payload.filter === 'all' || payload.filter === 'got' || payload.filter === 'missing') state.deck.filter = payload.filter;
      return buildStagePayload();
    default:
      throw new Error(t(`未知舞台动作：${action}`, `Unknown stage action: ${action}`));
  }
}

function refreshNotesView() {
  refreshSpreadLocale();
  ensureDailyInitialized();
  refreshSettingsSurface();
  publishStageState('notes.updated');
}

function handleNoteChange(params, saved) {
  const path = normalizeNotePath(params.path || params.note_path);
  if (path) state.noteTextCache.delete(path);
  else if (!saved) state.noteTextCache.clear();
  const synced = syncNotes(true, state.notesSynced ? state.activePath : undefined);
  const note = synced && saved ? state.notesByPath.get(path) : null;
  if (note) {
    const { daily } = currentNotebookBucket();
    if (daily.note_path === path && daily.date === localDateKey()) {
      delete daily.doubt_questions;
      delete daily.doubt_source;
    }
    if (state.table.spread?.cards.some((card) => card.note?.path === path)) clearSpreadReading();
    recordCollected(note, false, true);
    saveStore();
  }
  refreshNotesView();
}

function handleEvent(params) {
  switch (params.event) {
    case 'locale.changed':
      if (params.locale) {
        updateLocale(String(params.locale));
        publishStageState('locale.changed');
      }
      break;
    case 'theme.changed': {
      if (params.skin_id !== SKIN_ID) break;
      const enabled = typeof params.enabled === 'boolean' ? params.enabled : params.tarot;
      if (typeof enabled === 'boolean') {
        syncThemeState(enabled);
        refreshSettingsSurface();
      }
      break;
    }
    case 'note.saved':
    case 'note.deleted':
      handleNoteChange(params, params.event === 'note.saved');
      break;
    case 'note.opened':
    case 'note.active_changed': {
      const eventPath = normalizeNotePath(params.path || params.note_path || '');
      state.activePath = eventPath;
      syncNotes(true, eventPath);
      if (state.table.spread || state.daily.card) refreshNotesView();
      break;
    }
  }
  return { handled: true };
}

serve((method, params) => {
  try {
    switch (method) {
      case 'plugin.initialize': {
        state = createState();
        state.locale = String(params.locale || 'zh');
        state.notebookRoot = cleanNotePath(params.notebook_root);
        const caps = params.ui_capabilities;
        state.metricTone = Array.isArray(caps) ? caps.includes('metric_tone') : Boolean(caps?.metric_tone);
        const found = loadStore();
        const restoreSkin = found ? state.store.skin_enabled : params.tarot === true;
        if (!restoreSkin || !setThemeSkin(true)) syncTitlebarButton();
        state.deck.selectedId = pickInitialDeckSelection();
        return { ready: true };
      }
      case 'plugin.render': {
        const wanted = params.values?.tarot_enabled;
        if (typeof wanted === 'boolean' && wanted !== state.skinEnabled && !setThemeSkin(wanted)) {
          return settingsResult(skinUnavailable());
        }
        return settingsResult();
      }
      case 'plugin.action': {
        const id = params.action_id;
        const room = ROOM_COMMANDS.get(id);
        if (room || id === 'toggle_skin') {
          const result = room ? openRoom(room) : toggleSkin();
          return { ...result, ...settingsResult(result.status) };
        }
        const status = t('未知操作', 'Unknown action');
        return { ok: false, tone: 'warning', status, ...settingsResult(status) };
      }
      case 'plugin.command': {
        const id = params.command_id;
        const room = id === 'toggle_tarot' ? 'table' : ROOM_COMMANDS.get(id);
        if (room || id === 'toggle_skin') {
          const result = room ? openRoom(room) : toggleSkin();
          refreshSettingsSurface();
          return result;
        }
        return { ok: false, tone: 'warning', status: t('未知命令', 'Unknown command') };
      }
      case 'plugin.event':
        return handleEvent(params);
      case 'plugin.stage_action': {
        const action = String(params.action || params.action_id || '');
        return handleStageAction(action, asRecord(params.payload ?? params.data));
      }
      case 'plugin.shutdown':
        return { ok: true };
      default:
        throw new Error(t(`不支持的方法：${method}`, `Unsupported method: ${method}`));
    }
  } catch (err) {
    throw new Error(localizeError(err?.message || err));
  }
});
