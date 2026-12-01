import { processTimeline, isVacation, roleMatrix, teamFull, weekCellLabel, rolePersonDays, capacityDeficits, formatMonthLabel, formatQuarterLabel, formatQuarterSpan, quartersFromWeeks, weeksInQuarters, WORK_DAYS_PER_MONTH, taskGroup } from './process.js';
import { anonymizeTimeline, anonymizeRoster, isSharePage, shareDataPath } from './anon.js';

const state = {
  catalog: [],
  timelineId: null,
  data: null,
  roster: { people: [] },
  teamKeys: [],
  activeTeams: new Set(),
  role: '',
  type: '',
  person: '',
  query: '',
  week: '',
  quarters: new Set(),
  tab: 'gantt',
  sort: { col: null, asc: true },
};

function esc(value) {
  if (!value) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function currentWeekIso(weeks) {
  const today = new Date();
  const todayKey = today.toISOString().slice(0, 10);
  let current = '';
  for (const week of weeks) {
    if (week.iso <= todayKey) current = week.iso;
  }
  return current;
}

function availableQuarters() {
  return quartersFromWeeks(state.data?.weeks || []);
}

function selectedQuarterKeys() {
  const all = availableQuarters();
  const selected = all.filter((key) => state.quarters.has(key));
  return selected.length ? selected : all;
}

function visibleWeeks() {
  return weeksInQuarters(state.data.weeks, selectedQuarterKeys());
}

function visibleWeekSet() {
  return new Set(visibleWeeks().map((week) => week.iso));
}

function syncUrl() {
  const url = new URL(window.location.href);
  if (state.timelineId) url.searchParams.set('timeline', state.timelineId);
  const all = availableQuarters();
  const selected = selectedQuarterKeys();
  if (!all.length || selected.length === all.length) url.searchParams.delete('quarter');
  else url.searchParams.set('quarter', selected.join(','));
  history.replaceState({}, '', url);
}

function applyQuarterParam() {
  const all = availableQuarters();
  state.quarters = new Set(all);
  const raw = new URLSearchParams(window.location.search).get('quarter');
  if (!raw) return;
  const available = new Set(all);
  const requested = raw.split(/[+,]/).map((item) => item.trim()).filter((key) => available.has(key));
  if (requested.length) state.quarters = new Set(requested);
}

function teamBadge(teamKey) {
  const cfg = state.data.teams[teamKey];
  if (!cfg) return esc(teamKey);
  return `<span class="team-badge" style="background:${cfg.bg};color:${cfg.color}">${esc(cfg.full)}</span>`;
}

function badgeByFullName(fullName) {
  const entry = Object.entries(state.data.teams).find(([, cfg]) => cfg.full === fullName);
  if (!entry) return `<span class="team-badge">${esc(fullName)}</span>`;
  return teamBadge(entry[0]);
}

function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
}

function dataFile(path) {
  return isSharePage() ? shareDataPath(path) : path;
}

async function fetchJson(path) {
  const requestPath = dataFile(path);
  if (window.EMBEDDED_FILES && (window.EMBEDDED_FILES[path] || window.EMBEDDED_FILES[requestPath])) {
    return JSON.parse(JSON.stringify(window.EMBEDDED_FILES[path] || window.EMBEDDED_FILES[requestPath]));
  }
  const res = await fetch(requestPath, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${requestPath}: ${res.status}`);
  return res.json();
}

async function loadCatalog() {
  try {
    const catalog = await fetchJson('timelines.json');
    state.catalog = catalog.timelines || [];
    return catalog.default || state.catalog[0]?.id;
  } catch {
    state.catalog = [{ id: 'origa-2026', title: 'РМ Орига', period: '12 октября 2026 — 10 мая 2027', file: 'data-origa-2026.json' }];
    return 'origa-2026';
  }
}

async function loadRoster() {
  try {
    const roster = await fetchJson('roster.json');
    state.roster = isSharePage() ? anonymizeRoster(roster) : roster;
  } catch {
    state.roster = { people: [] };
  }
}

async function loadTimeline(id) {
  const meta = state.catalog.find((item) => item.id === id) || state.catalog[0];
  if (!meta) throw new Error('Нет таймлайнов в каталоге');
  const raw = await fetchJson(meta.file);
  state.timelineId = meta.id;
  state.data = processTimeline(isSharePage() ? anonymizeTimeline(raw) : raw);
  state.teamKeys = Object.keys(state.data.teams);
  state.activeTeams = new Set(state.teamKeys);
  state.role = '';
  state.type = '';
  state.person = '';
  state.query = '';
  state.week = '';
  applyQuarterParam();
  state.sort = { col: null, asc: true };
  document.title = `${meta.title} — Календаризация команд`;
  document.getElementById('subtitle').textContent = meta.period
    ? `${meta.period} · ресурсы и пересечения`
    : 'Ресурсы, роли и пересечения по неделям';
  const generated = state.data.generated
    ? 'обновлено ' + new Date(state.data.generated).toLocaleString('ru-RU')
    : 'пересечения считаются автоматически';
  document.getElementById('generated').textContent = generated;
}

function renderTimelineSwitch() {
  const root = document.getElementById('timelineSwitch');
  if (state.catalog.length <= 1) {
    root.innerHTML = '';
    root.hidden = true;
    return;
  }
  root.hidden = false;
  root.innerHTML = state.catalog.map((item) => {
    const active = item.id === state.timelineId ? 'active' : '';
    return `<button class="timeline-btn ${active}" data-id="${esc(item.id)}">${esc(item.title)}</button>`;
  }).join('');
  root.querySelectorAll('button').forEach((btn) => {
    btn.onclick = async () => {
      if (btn.dataset.id === state.timelineId) return;
      await loadTimeline(btn.dataset.id);
      syncUrl();
      bindStaticControls();
      renderAll();
    };
  });
}

function bindStaticControls() {
  const roleSel = document.getElementById('roleFilter');
  const typeSel = document.getElementById('typeFilter');
  const search = document.getElementById('search');
  roleSel.innerHTML = '<option value="">Все роли</option>';
  uniqueSorted(state.data.entries.map((entry) => entry.role)).forEach((role) => {
    const option = document.createElement('option');
    option.value = role;
    option.textContent = role;
    roleSel.appendChild(option);
  });
  typeSel.innerHTML = '<option value="">Все типы</option>';
  uniqueSorted(state.data.entries.map((entry) => entry.type)).forEach((type) => {
    const option = document.createElement('option');
    option.value = type;
    option.textContent = type;
    typeSel.appendChild(option);
  });
  const chips = document.getElementById('teamChips');
  chips.innerHTML = '';
  if (!personMode()) state.teamKeys.forEach((key) => {
    const cfg = state.data.teams[key];
    const chip = document.createElement('button');
    chip.className = 'chip on';
    chip.textContent = cfg.full;
    chip.style.background = cfg.color;
    chip.onclick = () => {
      if (state.activeTeams.has(key)) {
        state.activeTeams.delete(key);
        chip.classList.remove('on');
        chip.style.background = '';
      } else {
        state.activeTeams.add(key);
        chip.classList.add('on');
        chip.style.background = cfg.color;
      }
      renderAll();
    };
    chips.appendChild(chip);
  });
  search.value = '';
  roleSel.value = '';
  typeSel.value = '';
  const personSel = document.getElementById('personFilter');
  if (personSel) {
    personSel.innerHTML = '<option value="">Все исполнители</option>';
    uniqueSorted(state.data.entries.filter((entry) => entry.isPerson).map((entry) => entry.resource)).forEach((person) => {
      const option = document.createElement('option');
      option.value = person;
      option.textContent = person;
      personSel.appendChild(option);
    });
    personSel.value = '';
    personSel.onchange = () => {
      state.person = personSel.value;
      renderAll();
    };
  }
  search.oninput = () => {
    state.query = search.value.toLowerCase();
    renderAll();
  };
  roleSel.onchange = () => {
    state.role = roleSel.value;
    renderAll();
  };
  typeSel.onchange = () => {
    state.type = typeSel.value;
    renderAll();
  };
}

function matchesFilters(entry) {
  if (!personMode() && !state.activeTeams.has(entry.team)) return false;
  if (state.role && entry.role !== state.role) return false;
  if (!personMode() && state.type && entry.type !== state.type) return false;
  if (state.person && entry.resource !== state.person) return false;
  const vis = visibleWeekSet();
  if (entry.noCalendar) {
    if (state.week) return false;
  } else {
    const occupied = Object.entries(entry.weeks || {}).some(([iso, value]) => value && vis.has(iso));
    if (!occupied) return false;
    if (state.week && vis.has(state.week) && !entry.weeks[state.week]) return false;
  }
  if (state.query) {
    const hay = `${entry.task} ${entry.resource} ${entry.ticket} ${entry.role} ${entry.type}`.toLowerCase();
    if (!hay.includes(state.query)) return false;
  }
  return true;
}

function filterEntries() {
  const entries = state.data.entries.filter(matchesFilters);
  const col = state.sort.col;
  if (!col) return entries;
  return [...entries].sort((a, b) => {
    const av = (a[col] || '').toString();
    const bv = (b[col] || '').toString();
    return state.sort.asc ? av.localeCompare(bv, 'ru') : bv.localeCompare(av, 'ru');
  });
}

function isConflictWeekRole(weekIso, role) {
  return state.data.conflicts.some((conflict) => conflict.week === weekIso && conflict.role === role);
}

function personMode() {
  return Boolean(state.data && state.data.personMode);
}

const DEFAULT_LEGEND = `
  <span><i class="dot conflict"></i> Пересечение роли</span>
  <span><i class="dot vacation"></i> Отпуск</span>
  <span><i class="dot current"></i> Текущая неделя</span>
  <span><i class="dot multi"></i> 2+ команд активны</span>
  <span>Число в клетке — дни занятости на неделе</span>
  <span>Ёмкость — штат × 22 раб. дня в месяц, не строки ганта</span>
`;

const PERSON_LEGEND = `
  <span><i class="dot conflict"></i> Перегруз человека, больше 5 чд</span>
  <span><i class="dot vacation"></i> Работа в неделю отпуска</span>
  <span><i class="dot current"></i> Текущая неделя</span>
  <span><i class="dot multi"></i> После дедлайна 19.02</span>
  <span>Серая колонка — праздники 04.01, не занятость</span>
  <span>Число в клетке — 5 чд за заливку. «чд» из файла подсвечивается, если не сходится</span>
`;

function syncModeChrome() {
  const enabled = personMode();
  const personSel = document.getElementById('personFilter');
  if (personSel) personSel.hidden = !enabled;
  for (const name of ['vacations', 'deadline', 'needs']) {
    const tab = document.querySelector(`#tabs [data-tab="${name}"]`);
    if (tab) tab.hidden = !enabled;
  }
  const capacity = document.querySelector('#tabs [data-tab="capacity"]');
  if (capacity) capacity.hidden = enabled;
  const typeSel = document.getElementById('typeFilter');
  if (typeSel) typeSel.hidden = enabled;
  const teamChips = document.getElementById('teamChips');
  if (teamChips) teamChips.hidden = enabled;
  const conflictsTab = document.querySelector('#tabs [data-tab="conflicts"]');
  if (conflictsTab) conflictsTab.textContent = enabled ? 'Пересечения людей' : 'Пересечения';
  const legend = document.getElementById('legend');
  if (legend) legend.innerHTML = enabled ? PERSON_LEGEND : DEFAULT_LEGEND;
  const banner = document.getElementById('deficitBanner');
  if (banner) banner.hidden = enabled;
  if (enabled && state.tab === 'capacity') showTab('gantt');
  if (!enabled && ['vacations', 'deadline', 'needs'].includes(state.tab)) showTab('gantt');
}

function personConflictFor(weekIso, resource) {
  return (state.data.personConflicts || []).find((conflict) => conflict.week === weekIso && conflict.person === resource);
}

function vacationHit(weekIso, resource) {
  return (state.data.vacationConflicts || []).some((conflict) => conflict.week === weekIso && conflict.person === resource);
}

function visiblePersonConflicts() {
  const vis = visibleWeekSet();
  return (state.data.personConflicts || []).filter((conflict) => vis.has(conflict.week));
}

function renderQuarterChips() {
  const root = document.getElementById('quarterChips');
  if (!root) return;
  const all = availableQuarters();
  root.innerHTML = '';
  if (all.length <= 1) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  all.forEach((key) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = state.quarters.has(key) ? 'chip on' : 'chip';
    chip.dataset.quarter = key;
    chip.textContent = formatQuarterLabel(key);
    chip.onclick = () => {
      if (state.quarters.has(key)) {
        state.quarters.delete(key);
        if (!state.quarters.size) state.quarters = new Set(all);
      } else {
        state.quarters.add(key);
      }
      if (state.week && !visibleWeekSet().has(state.week)) state.week = '';
      syncUrl();
      renderAll();
    };
    root.appendChild(chip);
  });
}

function capacityInput() {
  const baseWeeks = visibleWeeks();
  const weeks = state.week && baseWeeks.some((week) => week.iso === state.week)
    ? baseWeeks.filter((week) => week.iso === state.week)
    : baseWeeks;
  const entries = state.data.entries.filter((entry) => {
    if (state.role && entry.role !== state.role) return false;
    if (state.type && entry.type !== state.type) return false;
    if (state.query) {
      const hay = `${entry.task} ${entry.resource} ${entry.ticket} ${entry.role} ${entry.type}`.toLowerCase();
      if (!hay.includes(state.query)) return false;
    }
    return Object.keys(entry.weeks || {}).length > 0;
  });
  return { weeks, entries, roster: state.roster, teams: state.data.teams };
}

function visibleCapacity() {
  return rolePersonDays(capacityInput(), { teams: [...state.activeTeams] });
}

function visibleDeficits() {
  const baseWeeks = visibleWeeks();
  const weeks = state.week && baseWeeks.some((week) => week.iso === state.week)
    ? baseWeeks.filter((week) => week.iso === state.week)
    : baseWeeks;
  return capacityDeficits(
    { weeks, entries: state.data.entries, roster: state.roster, teams: state.data.teams },
    { teams: [...state.activeTeams] }
  );
}

function signedDays(value) {
  if (value > 0) return `+${formatNumber(value)}`;
  if (value < 0) return formatNumber(value);
  return '0';
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return '∞';
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

function formatFte(value) {
  return formatNumber(value);
}

function formatLoad(load) {
  if (!Number.isFinite(load)) return '∞';
  return `${Math.round(load * 100)}%`;
}

function renderStats() {
  const active = state.data.entries.filter((entry) => Object.keys(entry.weeks || {}).length > 0 || entry.noCalendar);
  const visible = filterEntries();
  const weeks = visibleWeeks();
  const vis = visibleWeekSet();
  const quarterKeys = selectedQuarterKeys();
  const quarterHint = quarterKeys.map(formatQuarterLabel).join(', ');
  if (personMode()) {
    const conflicts = visiblePersonConflicts();
    const people = new Set(conflicts.map((conflict) => conflict.person));
    const vacations = (state.data.vacationConflicts || []).filter((conflict) => vis.has(conflict.week));
    const after = (state.data.afterDeadline || []).filter((item) => item.weeks.some((week) => vis.has(week.week)));
    const needs = (state.data.needs || []).filter((item) => vis.has(item.week));
    const tasks = new Set(visible.map((entry) => entry.task));
    document.getElementById('stats').innerHTML = [
      ['Задач', tasks.size, `${visible.length} строк`],
      ['Людей с перегрузом', people.size, `${conflicts.length} недель × человек`],
      ['Конфликтов с отпуском', vacations.length, 'работа в неделю отпуска'],
      ['После 19.02', after.length, 'строк с заливкой'],
      ['Потребностей', needs.length, 'роль × неделя'],
      ['Недель', weeks.length, (weeks[0]?.label || '') + ' — ' + (weeks.at(-1)?.label || '')],
    ].map(statCard).join('');
    return;
  }
  const conflicts = state.data.conflicts.filter((conflict) => vis.has(conflict.week));
  const deficits = visibleDeficits();
  const deficitRoles = uniqueSorted(deficits.map((item) => item.role));
  document.getElementById('stats').innerHTML = [
    ['Строк в плане', visible.length, `из ${active.length}`],
    ['Пересечений', conflicts.length, 'роль × неделя'],
    ['Недель', weeks.length, (weeks[0]?.label || '') + ' — ' + (weeks.at(-1)?.label || '')],
    ['Команд', state.teamKeys.length, 'в выбранном таймлайне'],
    [quarterKeys.length === 1 ? 'Квартал' : 'Кварталы', quarterKeys.length, quarterHint || 'в выбранном таймлайне'],
    ['Дефицит', deficits.length, deficitRoles.length ? deficitRoles.join(', ') : 'роль × команда'],
  ].map(statCard).join('');
}

function statCard([label, value, hint]) {
  return `<article class="stat">
      <div class="val">${esc(value)}</div>
      <div class="lbl">${esc(label)}</div>
      <div class="muted">${esc(hint || '')}</div>
    </article>`;
}

function deficitPairWord(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'пара';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'пары';
  return 'пар';
}

function groupedDeficits(items) {
  const map = new Map();
  for (const item of items) {
    if (!map.has(item.role)) map.set(item.role, []);
    map.get(item.role).push(item);
  }
  return [...map.entries()].sort((a, b) => {
    const sumA = a[1].reduce((sum, item) => sum + item.balance, 0);
    const sumB = b[1].reduce((sum, item) => sum + item.balance, 0);
    return sumA - sumB || a[0].localeCompare(b[0], 'ru');
  });
}

function renderDeficitBanner() {
  const root = document.getElementById('deficitBanner');
  if (!root) return;
  if (personMode()) {
    root.hidden = true;
    root.innerHTML = '';
    return;
  }
  root.hidden = false;
  const items = visibleDeficits();
  if (!items.length) {
    root.className = 'deficit-banner';
    root.innerHTML = `<div class="deficit-head">
      <h2>Нет дефицита штата</h2>
      <p>В выбранном периоде спрос команд не превышает ёмкость</p>
    </div>`;
    return;
  }
  root.className = 'deficit-banner has-deficit';
  const groups = groupedDeficits(items);
  const rows = groups.map(([role, teams]) => {
    const chips = teams.map((item) => {
      const cfg = state.data.teams[item.team];
      const badge = cfg
        ? `<span class="team-badge" style="background:${cfg.bg};color:${cfg.color}">${esc(item.teamFull)}</span>`
        : esc(item.teamFull);
      return `<button type="button" class="deficit-chip" data-role="${esc(item.role)}" data-team="${esc(item.team)}" title="${esc(item.role)} · ${esc(item.teamFull)} · спрос ${formatNumber(item.days)} · ёмкость ${formatNumber(item.capacity)}">
        ${badge}
        <span class="deficit">${esc(signedDays(item.balance))}</span>
      </button>`;
    }).join('');
    return `<div class="deficit-role">
      <div class="deficit-role-name">${esc(role)}</div>
      <div class="deficit-teams">${chips}</div>
    </div>`;
  }).join('');
  root.innerHTML = `<div class="deficit-head">
    <h2>Дефицит штата</h2>
    <p>${items.length} ${deficitPairWord(items.length)} роль × команда · клик открывает человеко-дни</p>
  </div>
  <div class="deficit-groups">${rows}</div>`;
  root.querySelectorAll('.deficit-chip').forEach((btn) => {
    btn.onclick = () => {
      const role = btn.dataset.role;
      state.role = role;
      const roleSel = document.getElementById('roleFilter');
      if (roleSel) roleSel.value = role;
      showTab('capacity');
      renderAll();
    };
  });
}

function renderHeatmap() {
  const weeks = visibleWeeks();
  const vis = visibleWeekSet();
  const current = currentWeekIso(weeks);
  document.getElementById('heatmap').innerHTML = state.data.weekly.filter((week) => vis.has(week.week)).map((week) => {
    const conflictCount = personMode()
      ? (state.data.personConflicts || []).filter((conflict) => conflict.week === week.week).length
      : week.conflicts.length;
    const hot = conflictCount >= 4;
    const warm = conflictCount >= 1 && !hot;
    const on = state.week === week.week ? 'on' : '';
    const now = week.week === current ? 'current' : '';
    const cls = ['heat-cell', hot ? 'hot' : '', warm ? 'warm' : '', on, now].filter(Boolean).join(' ');
    const caption = personMode()
      ? (conflictCount ? `${conflictCount} перегруз.` : 'без перегруза')
      : (conflictCount ? `${conflictCount} пересеч.` : 'без пересечений');
    return `<button class="${cls}" data-week="${week.week}">
      <div class="w">${esc(week.weekLabel)}</div>
      <div class="n">${week.total}</div>
      <div class="w">${caption}</div>
    </button>`;
  }).join('');
  document.querySelectorAll('#heatmap [data-week]').forEach((btn) => {
    btn.onclick = () => {
      state.week = state.week === btn.dataset.week ? '' : btn.dataset.week;
      renderAll();
    };
  });
}

function bindSort(selector, rerender) {
  document.querySelectorAll(`${selector} th[data-col]`).forEach((th) => {
    th.onclick = () => {
      const col = th.dataset.col;
      if (state.sort.col === col) state.sort.asc = !state.sort.asc;
      else {
        state.sort.col = col;
        state.sort.asc = true;
      }
      rerender();
    };
  });
}

function weekColumnClass(week, current, firstAfter) {
  const holiday = (state.data.holidayWeeks || []).includes(week.iso);
  const after = Boolean(state.data.deadline) && week.iso > state.data.deadline;
  return [
    week.iso === current ? 'current-week' : '',
    holiday ? 'holiday-col' : '',
    after ? 'after-deadline' : '',
    after && week.iso === firstAfter ? 'deadline-cut' : '',
  ].filter(Boolean).join(' ');
}

function entryMarks(entry) {
  const marks = [];
  if ((entry.flags || []).includes('swapped-be-fe')) marks.push('BE/FE в файле перепутаны');
  if ((entry.flags || []).includes('suspicious-copy')) marks.push('подозрение на копипаст');
  if (entry.noCalendar) marks.push('без календаря, обсуждается');
  return marks;
}

function renderGantt() {
  const entries = filterEntries();
  const weeks = visibleWeeks();
  const current = currentWeekIso(weeks);
  const firstAfter = (state.data.deadline && weeks.find((week) => week.iso > state.data.deadline)?.iso) || '';
  const thead = document.querySelector('#ganttTable thead');
  const tbody = document.querySelector('#ganttTable tbody');
  const weekHeaders = weeks.map((week) => {
    const cls = weekColumnClass(week, current, firstAfter);
    const holiday = (state.data.holidayWeeks || []).includes(week.iso);
    const title = holiday ? 'Праздники, не занятость' : (week.iso === firstAfter ? 'Дедлайн 19.02 — дальше работы после срока' : '');
    return `<th class="${cls}" title="${esc(title)}">${esc(week.label)}</th>`;
  }).join('');
  const share = isSharePage();
  const grouped = personMode();
  document.querySelector('#ganttTable').classList.toggle('person-gantt', grouped);
  const daysHeader = grouped ? '<th data-col="declaredDays">чд</th>' : '';
  thead.innerHTML = `<tr>
    ${grouped ? '' : '<th class="sticky-col col-team" data-col="team">Команда</th>'}
    <th class="sticky-col col-task" data-col="task">Задача</th>
    <th data-col="resource">${share ? 'Специальность' : 'Ресурс'}</th>
    <th data-col="role">Роль</th>
    ${daysHeader}
    ${share ? '' : '<th data-col="ticket">Тикет</th>'}
    ${weekHeaders}
  </tr>`;

  const leading = share ? 4 : 5;
  if (!entries.length) {
    tbody.innerHTML = `<tr><td colspan="${leading + weeks.length}" class="empty">Нет данных по фильтрам</td></tr>`;
    return;
  }

  const ordered = grouped && !state.sort.col ? [...entries].sort(compareByTask) : entries;
  let lastGroup = '';
  tbody.innerHTML = ordered.map((entry) => {
    const cfg = grouped ? { color: '#3c6e86' } : (state.data.teams[entry.team] || {});
    const group = grouped && !state.sort.col ? taskGroup(entry.task) : null;
    const groupRow = group && group.label !== lastGroup
      ? `<tr class="task-group"><td colspan="${leading + weeks.length}">${esc(group.label)}</td></tr>`
      : '';
    if (group) lastGroup = group.label;
    const cells = weeks.map((week) => {
      const value = entry.weeks[week.iso];
      const colCls = weekColumnClass(week, current, firstAfter);
      if (!value) return `<td class="week-cell ${colCls}"></td>`;
      const shown = weekCellLabel(value);
      const vacation = isVacation(value);
      const overload = personMode() ? personConflictFor(week.iso, entry.resource) : null;
      const conflict = personMode() ? Boolean(overload) : isConflictWeekRole(week.iso, entry.role);
      const onVacation = personMode() && vacationHit(week.iso, entry.resource);
      const cls = [
        'week-cell',
        'filled',
        colCls,
        vacation ? 'vacation' : '',
        !vacation && conflict ? 'conflict' : '',
        !vacation && onVacation ? 'vacation-hit' : '',
      ].filter(Boolean).join(' ');
      const bg = vacation || conflict ? '' : `background:${cfg.color || '#2E75B6'};color:#fff;`;
      const title = vacation
        ? 'отпуск'
        : (overload ? `${overload.days} чд: ${overload.tasks.join('; ')}` : (onVacation ? 'работа в неделю отпуска' : `${shown} дн.`));
      return `<td class="${cls}" style="${bg}" title="${esc(title)}">${esc(shown)}</td>`;
    }).join('');
    const marks = entryMarks(entry);
    const daysCell = grouped ? declaredDaysCell(entry) : '';
    return `${groupRow}<tr>
      ${grouped ? '' : `<td class="sticky-col col-team">${teamBadge(entry.team)}</td>`}
      <td class="sticky-col col-task task-cell">${esc(entry.task)}${marks.map((mark) => `<span class="flag-note">${esc(mark)}</span>`).join('')}</td>
      <td>${esc(entry.resource)}</td>
      <td>${esc(entry.role)}</td>
      ${daysCell}
      ${share ? '' : `<td>${esc(entry.ticket)}</td>`}
      ${cells}
    </tr>`;
  }).join('');

  bindSort('#ganttTable', renderGantt);
}

function compareByTask(a, b) {
  const left = taskGroup(a.task);
  const right = taskGroup(b.task);
  if (left.order !== right.order) return left.order - right.order;
  if (!left.number && !right.number) return (a.row || 0) - (b.row || 0);
  const number = left.number.localeCompare(right.number, 'ru', { numeric: true });
  if (number) return number;
  return (a.row || 0) - (b.row || 0);
}

function declaredDaysCell(entry) {
  if (entry.declaredDays == null || entry.declaredDays === '') return '<td class="muted">—</td>';
  if (entry.daysMismatch) {
    return `<td class="mismatch" title="В колонке чд ${esc(entry.declaredDays)}, по заливке ${esc(entry.paintedDays)}">${esc(entry.declaredDays)} ≠ ${esc(entry.paintedDays)}</td>`;
  }
  return `<td>${esc(entry.declaredDays)}</td>`;
}

function renderConflicts() {
  const note = document.getElementById('conflictsNote');
  if (personMode()) {
    if (note) {
      note.hidden = false;
      note.textContent = 'Один человек на двух и более задачах в одну неделю (больше 5 чд). В клетке — список задач. Полоски Миши Б на комбо 3.1–3.5 помечены как копипаст.';
    }
    renderPersonConflicts();
    return;
  }
  if (note) note.hidden = true;
  const rows = state.data.conflicts.filter((conflict) => {
    if (state.role && conflict.role !== state.role) return false;
    if (state.week && conflict.week !== state.week) return false;
    if (!visibleWeekSet().has(conflict.week)) return false;
    const teamMatch = conflict.teams.some((full) => {
      const key = Object.entries(state.data.teams).find(([, cfg]) => cfg.full === full)?.[0];
      return key && state.activeTeams.has(key);
    });
    if (!teamMatch) return false;
    if (state.query && !(conflict.role + conflict.teams.join() + conflict.tasks.join()).toLowerCase().includes(state.query)) {
      return false;
    }
    return true;
  });

  const thead = document.querySelector('#conflictsTable thead');
  const tbody = document.querySelector('#conflictsTable tbody');
  thead.innerHTML = `<tr><th>Неделя</th><th>Роль</th><th>Команды</th><th>${isSharePage() ? 'Специальности' : 'Задачи'}</th></tr>`;
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty">Нет пересечений по фильтрам</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map((conflict) => `<tr class="conflict-row">
    <td>${esc(conflict.weekLabel)}</td>
    <td><strong>${esc(conflict.role)}</strong></td>
    <td>${conflict.teams.map(badgeByFullName).join(' ')}</td>
    <td><div class="conflict-tasks">${conflict.tasks.map(esc).join('<br>')}</div></td>
  </tr>`).join('');
}

function renderPersonConflicts() {
  const rows = visiblePersonConflicts().filter((conflict) => {
    if (state.week && conflict.week !== state.week) return false;
    if (state.person && conflict.person !== state.person) return false;
    if (state.role && !(conflict.roles || []).includes(state.role)) return false;
    if (state.query && !`${conflict.person} ${conflict.tasks.join(' ')}`.toLowerCase().includes(state.query)) return false;
    return true;
  });
  const thead = document.querySelector('#conflictsTable thead');
  const tbody = document.querySelector('#conflictsTable tbody');
  thead.innerHTML = '<tr><th>Неделя</th><th>Исполнитель</th><th>Чд</th><th>Задачи</th></tr>';
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty">Нет перегруза по фильтрам</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map((conflict) => `<tr class="conflict-row">
    <td>${esc(conflict.weekLabel)}</td>
    <td><strong>${esc(conflict.person)}</strong>${conflict.suspicious ? '<span class="flag-note">копипаст</span>' : ''}</td>
    <td>${esc(conflict.days)}</td>
    <td><div class="conflict-tasks">${conflict.tasks.map(esc).join('<br>')}</div></td>
  </tr>`).join('');
}

function renderVacations() {
  const note = document.getElementById('vacationsNote');
  const thead = document.querySelector('#vacationsTable thead');
  const tbody = document.querySelector('#vacationsTable tbody');
  if (!thead || !tbody) return;
  const vis = visibleWeekSet();
  const rows = (state.data.vacationConflicts || []).filter((conflict) => {
    if (!vis.has(conflict.week)) return false;
    if (state.week && conflict.week !== state.week) return false;
    if (state.person && conflict.person !== state.person) return false;
    if (state.role && !conflict.tasks.some((task) => task.role === state.role)) return false;
    if (state.query && !`${conflict.person} ${conflict.tasks.map((task) => task.task).join(' ')}`.toLowerCase().includes(state.query)) return false;
    return true;
  });
  if (note) note.textContent = 'Работа человека в неделю, где у него отмечен отпуск. Отпуск сверяется по имени, а не по строке задачи.';
  thead.innerHTML = '<tr><th>Неделя</th><th>Исполнитель</th><th>Задачи</th><th>Откуда отпуск</th></tr>';
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty">Нет работы в недели отпусков</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map((conflict) => `<tr class="conflict-row">
    <td>${esc(conflict.weekLabel)}</td>
    <td><strong>${esc(conflict.person)}</strong></td>
    <td><div class="conflict-tasks">${conflict.tasks.map((task) => esc(`${task.task} · ${task.role}`)).join('<br>')}</div></td>
    <td class="muted">${esc(conflict.source)}</td>
  </tr>`).join('');
}

function renderDeadline() {
  const note = document.getElementById('deadlineNote');
  const thead = document.querySelector('#deadlineTable thead');
  const tbody = document.querySelector('#deadlineTable tbody');
  if (!thead || !tbody) return;
  const vis = visibleWeekSet();
  const rows = (state.data.afterDeadline || []).filter((item) => {
    if (!item.weeks.some((week) => vis.has(week.week))) return false;
    if (state.role && item.role !== state.role) return false;
    if (state.person && item.resource !== state.person) return false;
    if (state.week && !item.weeks.some((week) => week.week === state.week)) return false;
    if (state.query && !`${item.task} ${item.resource} ${item.role}`.toLowerCase().includes(state.query)) return false;
    return true;
  });
  if (note) note.textContent = 'Заливка на неделях после 19.02.2027. Красная колонка в файле — этот дедлайн, не неделя работ.';
  thead.innerHTML = '<tr><th>Задача</th><th>Роль</th><th>Исполнитель</th><th>Недели</th></tr>';
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty">Нет работ после 19.02</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map((item) => `<tr class="conflict-row">
    <td>${esc(item.task)}</td>
    <td>${esc(item.role)}</td>
    <td>${esc(item.resource)}</td>
    <td>${item.weeks.map((week) => esc(week.label)).join(', ')}</td>
  </tr>`).join('');
}

function renderNeeds() {
  const note = document.getElementById('needsNote');
  const thead = document.querySelector('#needsTable thead');
  const tbody = document.querySelector('#needsTable tbody');
  if (!thead || !tbody) return;
  const vis = visibleWeekSet();
  const rows = (state.data.needs || []).filter((item) => {
    if (!vis.has(item.week)) return false;
    if (state.week && item.week !== state.week) return false;
    if (state.role && item.role !== state.role) return false;
    if (state.query && !`${item.role} ${item.tasks.join(' ')}`.toLowerCase().includes(state.query)) return false;
    return true;
  });
  if (note) note.textContent = 'Нужен дополнительный человек. «Потребность» и «Потребность FE» не считаются загрузкой названного исполнителя.';
  thead.innerHTML = '<tr><th>Неделя</th><th>Роль</th><th>Сколько</th><th>Задачи</th></tr>';
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty">Нет потребностей по фильтрам</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map((item) => `<tr>
    <td>${esc(item.weekLabel)}</td>
    <td><strong>${esc(item.role)}</strong></td>
    <td>${esc(item.count)}</td>
    <td><div class="conflict-tasks">${item.tasks.map(esc).join('<br>')}</div></td>
  </tr>`).join('');
}

function personWeekGroups() {
  const groups = new Map();
  for (const entry of state.data.entries) {
    const group = taskGroup(entry.task);
    if (!groups.has(group.label)) groups.set(group.label, group);
  }
  return [...groups.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'ru'));
}

function renderWeekly() {
  const thead = document.querySelector('#weeklyTable thead');
  const tbody = document.querySelector('#weeklyTable tbody');
  const grouped = personMode();
  const groups = grouped ? personWeekGroups() : [];
  const teamHeaders = grouped
    ? groups.map((group) => `<th>${esc(group.label)}</th>`).join('')
    : state.teamKeys.map((key) => `<th>${esc(state.data.teams[key].full)}</th>`).join('');
  thead.innerHTML = grouped
    ? `<tr><th>Неделя</th><th>Всего</th>${teamHeaders}<th>Перегруз</th></tr>`
    : `<tr><th>Неделя</th><th>Всего</th>${teamHeaders}<th>Команды</th><th>Конфликты</th></tr>`;
  const vis = visibleWeekSet();
  const rows = state.data.weekly.filter((week) => vis.has(week.week) && (!state.week || week.week === state.week));
  tbody.innerHTML = rows.map((week) => {
    const personHits = personMode()
      ? (state.data.personConflicts || []).filter((conflict) => conflict.week === week.week)
      : [];
    const hasConflict = personMode() ? personHits.length > 0 : week.conflicts.length > 0;
    const multiTeam = !grouped && week.activeTeams.length >= 2;
    const cls = hasConflict ? 'conflict-row' : (multiTeam ? 'multi-row' : '');
    const conflicts = grouped
      ? personHits.map((conflict) => `${conflict.person} (${conflict.days} чд)`).join('; ')
      : week.conflicts.map((item) => `${item.role} (${item.teams.join('+')})`).join('; ');
    const teamCells = grouped
      ? groups.map((group) => {
        const count = state.data.entries.filter((entry) => {
          const value = entry.weeks && entry.weeks[week.week];
          return value && taskGroup(entry.task).label === group.label;
        }).length;
        return `<td>${count}</td>`;
      }).join('')
      : state.teamKeys.map((key) => {
        const name = state.data.teams[key].full;
        return `<td>${week.counts[name] ?? week.counts[key] ?? 0}</td>`;
      }).join('');
    const teamsCell = grouped ? '' : `<td>${esc(week.activeTeams.join(', '))}</td>`;
    return `<tr class="${cls}">
      <td>${esc(week.weekLabel)}</td>
      <td><strong>${week.total}</strong></td>
      ${teamCells}
      ${teamsCell}
      <td style="color:var(--danger)">${esc(conflicts)}</td>
    </tr>`;
  }).join('');
}

function renderRoles() {
  const weeks = visibleWeeks();
  const matrix = roleMatrix({ ...state.data, weeks }).filter((row) => !state.role || row.role === state.role);
  const current = currentWeekIso(weeks);
  const thead = document.querySelector('#rolesTable thead');
  const tbody = document.querySelector('#rolesTable tbody');
  thead.innerHTML = `<tr><th>Роль</th>${weeks.map((week) =>
    `<th class="${week.iso === current ? 'current-week' : ''}">${esc(week.label)}</th>`
  ).join('')}</tr>`;
  tbody.innerHTML = matrix.map((row) => {
    const cells = row.cells.map((cell) => {
      const count = personMode() ? cell.busy : cell.teams.length;
      const cls = personMode()
        ? (count ? 'role-cell one' : 'role-cell')
        : (count >= 2 ? 'role-cell conflict' : (count === 1 ? 'role-cell one' : 'role-cell'));
      const title = personMode()
        ? (count ? `занято ${count}` : 'нет загрузки')
        : (count ? `${cell.teams.join(', ')} · занято ${cell.busy}` : 'нет загрузки');
      return `<td class="${cls}${cell.week === current ? ' current-week' : ''}" title="${esc(title)}">${count || ''}</td>`;
    }).join('');
    return `<tr><td><strong>${esc(row.role || '—')}</strong></td>${cells}</tr>`;
  }).join('');
}

function renderCapacity() {
  if (personMode()) {
    const note = document.getElementById('capacityNote');
    if (note) note.textContent = '';
    const head = document.querySelector('#capacityTable thead');
    const body = document.querySelector('#capacityTable tbody');
    if (head) head.innerHTML = '';
    if (body) body.innerHTML = '';
    return;
  }
  const data = visibleCapacity();
  const note = document.getElementById('capacityNote');
  const keys = selectedQuarterKeys();
  const labels = keys.map(formatQuarterLabel);
  const shown = labels.length === 1 ? `Показан ${labels[0]}` : `Показаны ${labels.join(', ')}`;
  const span = formatQuarterSpan(keys);
  const monthCount = data.months.length;
  const shareNote = isSharePage()
    ? `${shown}${span ? `: ${span}` : ''} · ёмкость = штат × ${WORK_DAYS_PER_MONTH} × ${monthCount} мес. Баланс = ёмкость − человеко-дни из плана. Совмещённые люди считаются один раз. Роль без штата даёт дефицит на весь спрос.`
    : `${shown}${span ? `: ${span}` : ''} · ёмкость = штат × ${WORK_DAYS_PER_MONTH} × ${monthCount} мес. Баланс = ёмкость − человеко-дни из плана. Фикса = Домашний интернет, Репрайсы = Монетизация. Совмещённые (Судариков, Фёдорова) считаются один раз. Монетизация без дизайнера: спрос идёт в дефицит. Контент в штате нет.`;
  note.textContent = shareNote;
  const thead = document.querySelector('#capacityTable thead');
  const tbody = document.querySelector('#capacityTable tbody');
  const monthHeaders = data.months.map((month) => `<th>${esc(formatMonthLabel(month))}</th>`).join('');
  thead.innerHTML = `<tr>
    <th>Специальность</th>
    <th>FTE есть</th>
    <th>FTE нужно</th>
    <th>Чел.-дни</th>
    <th>Ёмкость</th>
    <th>Баланс</th>
    <th>Загрузка</th>
    ${monthHeaders}
  </tr>`;
  if (!data.rows.length) {
    tbody.innerHTML = `<tr><td colspan="${7 + data.months.length}" class="empty">Нет данных по фильтрам</td></tr>`;
    return;
  }
  tbody.innerHTML = data.rows.map((row) => {
    const monthCells = data.months.map((month) => {
      const cell = row.months[month];
      const cls = cell.balance < 0 ? 'deficit' : (cell.days ? 'surplus' : '');
      const title = `${cell.days} чел.-дн. · ${formatFte(cell.fte)} FTE · ёмкость ${formatNumber(cell.capacity)} · нужно ${formatFte(cell.neededFte)} · ${signedDays(cell.balance)}`;
      return `<td class="${cls}" title="${esc(title)}">${cell.days ? `${formatNumber(cell.days)} / ${signedDays(cell.balance)}` : '—'}</td>`;
    }).join('');
    const rowCls = row.balance < 0 ? 'deficit-row' : '';
    const names = isSharePage() ? (row.role || '') : ((row.names || []).join(', ') || 'нет в штате');
    return `<tr class="${rowCls}">
      <td><strong title="${esc(names)}">${esc(row.role)}</strong></td>
      <td title="${esc(names)}">${esc(formatFte(row.fte))}</td>
      <td>${esc(formatFte(row.neededFte))}</td>
      <td>${esc(formatNumber(row.days))}</td>
      <td>${esc(formatNumber(row.capacity))}</td>
      <td class="${row.balance < 0 ? 'deficit' : 'surplus'}"><strong>${esc(signedDays(row.balance))}</strong> ${esc(row.status)}</td>
      <td>${esc(formatLoad(row.load))}</td>
      ${monthCells}
    </tr>`;
  }).join('');
}

function renderAll() {
  syncModeChrome();
  renderTimelineSwitch();
  renderQuarterChips();
  renderStats();
  renderDeficitBanner();
  renderHeatmap();
  renderGantt();
  renderConflicts();
  renderVacations();
  renderDeadline();
  renderNeeds();
  renderWeekly();
  renderRoles();
  renderCapacity();
}

function showTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab').forEach((item) => item.classList.toggle('active', item.dataset.tab === tab));
  document.querySelectorAll('.panel').forEach((panel) => panel.classList.toggle('active', panel.id === 'panel-' + tab));
}

function bindTabs() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.onclick = () => showTab(btn.dataset.tab);
  });
}

async function boot() {
  try {
    const defaultId = await loadCatalog();
    await loadRoster();
    const requested = new URLSearchParams(window.location.search).get('timeline');
    await loadTimeline(requested || defaultId);
    bindTabs();
    bindStaticControls();
    renderAll();
  } catch (err) {
    document.querySelector('.layout').innerHTML = `<div class="error-box">
      <h2>Не удалось загрузить данные</h2>
      <p>Запустите локальный сервер в корне репозитория:</p>
      <p><code>python3 -m http.server 8080</code></p>
      <p>${esc(err.message)}</p>
    </div>`;
  }
}

boot();
