const PALETTE = [
  { color: '#2E75B6', bg: '#DDEBF7' },
  { color: '#C65911', bg: '#FCE4D6' },
  { color: '#7030A0', bg: '#E4DFEC' },
  { color: '#BF9000', bg: '#FFF2CC' },
  { color: '#548235', bg: '#E2EFDA' },
  { color: '#C00000', bg: '#F8CBAD' },
  { color: '#385723', bg: '#C6EFCE' },
  { color: '#1F4E79', bg: '#BDD7EE' },
];

export const TASK_LABEL_LIMIT = 45;

export function teamFull(teams, key) {
  return (teams && teams[key] && teams[key].full) || key;
}

export function truncateTask(task, limit = TASK_LABEL_LIMIT) {
  const text = task == null ? '' : String(task);
  return text.length > limit ? text.slice(0, limit) : text;
}

export function isVacation(value) {
  return String(value || '').toLowerCase().includes('отпуск');
}

export function weekCellLabel(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (isVacation(text)) return 'отпуск';
  const match = text.match(/^(\d+)/);
  if (match) return match[1];
  return text;
}

export const WORK_DAYS_PER_MONTH = 22;

export function occupancyDays(value) {
  if (!value) return 0;
  if (isVacation(value)) return 0;
  const parsed = Number(weekCellLabel(value));
  return Number.isFinite(parsed) ? parsed : 1;
}

export function weekMonthKey(isoMonday) {
  if (!isoMonday || !/^\d{4}-\d{2}-\d{2}$/.test(isoMonday)) return '';
  const date = new Date(`${isoMonday}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 2);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey) {
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const [, month] = String(monthKey).split('-');
  return months[Number(month) - 1] || monthKey;
}

export function weekQuarterKey(isoMonday) {
  const monthKey = weekMonthKey(isoMonday);
  if (!monthKey) return '';
  const [year, month] = monthKey.split('-');
  const quarter = Math.ceil(Number(month) / 3);
  if (!Number.isFinite(quarter) || quarter < 1 || quarter > 4) return '';
  return `${year}-Q${quarter}`;
}

export function formatQuarterLabel(quarterKey) {
  const match = String(quarterKey || '').match(/^(\d{4})-Q([1-4])$/);
  if (!match) return quarterKey || '';
  return `${match[2]}Q ${match[1]}`;
}

export function quartersFromWeeks(weeks = []) {
  return [...new Set(
    weeks.map((week) => weekQuarterKey(week && (week.iso || week))).filter(Boolean)
  )].sort();
}

export function weeksInQuarters(weeks = [], quarters) {
  const list = Array.isArray(weeks) ? weeks : [];
  const keys = Array.isArray(quarters)
    ? quarters.filter(Boolean)
    : [...(quarters || [])];
  if (!keys.length) return list;
  const allowed = new Set(keys);
  return list.filter((week) => allowed.has(weekQuarterKey(week && (week.iso || week))));
}

export function formatQuarterSpan(quarterKeys = []) {
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const keys = [...new Set([...quarterKeys].filter(Boolean))].sort();
  const monthIndexes = [];
  for (const key of keys) {
    const match = String(key).match(/^(\d{4})-Q([1-4])$/);
    if (!match) continue;
    const start = (Number(match[2]) - 1) * 3;
    monthIndexes.push(start, start + 2);
  }
  if (!monthIndexes.length) return '';
  const first = Math.min(...monthIndexes);
  const last = Math.max(...monthIndexes);
  return `${months[first]}–${months[last]}`;
}

function balanceStatus(balance) {
  if (balance < 0) return 'дефицит';
  if (balance > 0) return 'профицит';
  return 'норма';
}

export function canonicalTeam(roster, team) {
  const aliases = roster && roster.aliases ? roster.aliases : {};
  return aliases[team] || team;
}

export function rosterHeadcount(roster, role, selectedTeams) {
  const people = Array.isArray(roster && roster.people) ? roster.people : [];
  const selected = selectedTeams
    ? new Set([...selectedTeams].map((team) => canonicalTeam(roster, team)))
    : null;
  let fte = 0;
  const names = [];
  for (const person of people) {
    if ((person.role || '') !== role) continue;
    let personFte = 0;
    for (const alloc of person.allocations || []) {
      const team = canonicalTeam(roster, alloc.team);
      if (!selected || selected.has(team)) personFte += Number(alloc.fte) || 0;
    }
    if (personFte <= 0) continue;
    fte += Math.min(personFte, 1);
    names.push(person.name || person.id || role);
  }
  return { fte, people: names.length, names };
}

export function rolePersonDays(data = {}, options = {}) {
  const roster = options.roster || data.roster || { people: [] };
  const teamFilter = options.teams;
  const selectedTeams = Array.isArray(teamFilter) ? new Set(teamFilter.map((team) => canonicalTeam(roster, team))) : null;
  const weeks = normalizeWeeks(data.weeks, data.entries);
  const allowedWeeks = new Set(weeks.map((week) => week.iso));
  const entries = Array.isArray(data.entries) ? data.entries : [];
  const months = [...new Set(weeks.map((week) => weekMonthKey(week.iso)).filter(Boolean))].sort();
  const byRole = new Map();

  const ensure = (role) => {
    if (!byRole.has(role)) {
      byRole.set(role, { demand: new Map() });
    }
    return byRole.get(role);
  };

  for (const entry of entries) {
    const role = entry.role || '';
    if (!role || role === 'Отпуск') continue;
    const team = canonicalTeam(roster, entry.team);
    if (selectedTeams && !selectedTeams.has(team)) continue;
    const bucket = ensure(role);
    for (const [iso, value] of Object.entries(entry.weeks || {})) {
      if (!value) continue;
      if (allowedWeeks.size && !allowedWeeks.has(iso)) continue;
      const month = weekMonthKey(iso);
      if (!month) continue;
      bucket.demand.set(month, (bucket.demand.get(month) || 0) + occupancyDays(value));
    }
  }

  const monthCount = months.length || 1;
  const rows = [...byRole.keys()].sort((a, b) => a.localeCompare(b, 'ru')).map((role) => {
    const bucket = byRole.get(role);
    const headcount = rosterHeadcount(roster, role, teamFilter);
    const monthMap = {};
    for (const month of months) {
      const days = bucket.demand.get(month) || 0;
      const capacity = headcount.fte * WORK_DAYS_PER_MONTH;
      const balance = capacity - days;
      monthMap[month] = {
        days,
        fte: headcount.fte,
        people: headcount.people,
        capacity,
        balance,
        neededFte: days / WORK_DAYS_PER_MONTH,
        status: balanceStatus(balance),
      };
    }
    const days = Object.values(monthMap).reduce((sum, item) => sum + item.days, 0);
    const capacity = Object.values(monthMap).reduce((sum, item) => sum + item.capacity, 0);
    const balance = capacity - days;
    return {
      role,
      fte: headcount.fte,
      people: headcount.people,
      names: headcount.names,
      days,
      capacity,
      balance,
      neededFte: days / WORK_DAYS_PER_MONTH / monthCount,
      status: balanceStatus(balance),
      load: capacity ? days / capacity : (days ? Infinity : 0),
      months: monthMap,
    };
  });

  return { months, rows, workDaysPerMonth: WORK_DAYS_PER_MONTH };
}

export function capacityDeficits(data = {}, options = {}) {
  const roster = options.roster || data.roster || { people: [] };
  const teams = normalizeTeams(data.teams, data.entries);
  const teamFilter = options.teams;
  const keys = Array.isArray(teamFilter) && teamFilter.length
    ? [...new Set(teamFilter.map((team) => canonicalTeam(roster, team)))]
    : Object.keys(teams);
  const items = [];
  for (const team of keys) {
    const result = rolePersonDays(data, { roster, teams: [team] });
    const full = (teams[team] && teams[team].full) || teamFull(teams, team);
    for (const row of result.rows) {
      if (!(row.balance < 0)) continue;
      items.push({
        team,
        teamFull: full,
        role: row.role,
        fte: row.fte,
        days: row.days,
        capacity: row.capacity,
        balance: row.balance,
        status: row.status,
      });
    }
  }
  items.sort((a, b) => (
    a.balance - b.balance
    || a.role.localeCompare(b.role, 'ru')
    || a.teamFull.localeCompare(b.teamFull, 'ru')
  ));
  return items;
}

export function conflictTaskLabel(teams, entry) {
  const full = teamFull(teams, entry.team);
  return `[${full}] ${truncateTask(entry.task || '')} / ${entry.resource || ''}`;
}

export function normalizeTeams(rawTeams = {}, entries = []) {
  const teams = { ...rawTeams };
  for (const entry of entries) {
    if (entry.team && !teams[entry.team]) {
      teams[entry.team] = { full: String(entry.team).replace(/_/g, '/') };
    }
  }
  const normalized = {};
  Object.keys(teams).forEach((key, index) => {
    const value = teams[key];
    const palette = PALETTE[index % PALETTE.length];
    if (typeof value === 'string') {
      normalized[key] = { full: value, color: palette.color, bg: palette.bg };
      return;
    }
    normalized[key] = {
      full: value.full || key.replace(/_/g, '/'),
      color: value.color || palette.color,
      bg: value.bg || palette.bg,
    };
  });
  return normalized;
}

export function normalizeWeeks(rawWeeks, entries = []) {
  if (Array.isArray(rawWeeks) && rawWeeks.length) {
    return rawWeeks.map((week) => ({
      iso: week.iso || week.date || week.start,
      label: week.label || formatWeekLabel(week.iso || week.date || week.start),
    }));
  }
  const isoSet = new Set();
  for (const entry of entries) {
    Object.keys(entry.weeks || {}).forEach((iso) => isoSet.add(iso));
  }
  return [...isoSet].sort().map((iso) => ({ iso, label: formatWeekLabel(iso) }));
}

export function formatWeekLabel(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [, month, day] = iso.split('-');
  return `${day}.${month}`;
}

export function taskGroup(task) {
  const text = String(task || '').trim();
  const match = text.match(/^(\d+)(?:\.\d+)*/);
  if (!match) return { key: 'other', label: 'Без номера', order: 1000, number: '' };
  return { key: match[1], label: `${match[1]}.x`, order: Number(match[1]), number: match[0] };
}

function personTaskLabel(entry) {
  const role = entry.role ? ` · ${entry.role}` : '';
  return `${entry.task || ''}${role}`;
}

export function personOverloads(data = {}) {
  const teams = data.teams || {};
  const holiday = new Set(data.holidayWeeks || []);
  const labels = new Map((data.weeks || []).map((week) => [week.iso, week.label]));
  const grouped = new Map();
  for (const entry of data.entries || []) {
    if (!entry.isPerson || entry.isNeed || entry.noCalendar) continue;
    const person = String(entry.resource || '').trim();
    if (!person || person === '—' || person === '?' || person === '-') continue;
    for (const [iso, value] of Object.entries(entry.weeks || {})) {
      if (!value || isVacation(value) || holiday.has(iso)) continue;
      const days = occupancyDays(value);
      if (days <= 0) continue;
      const key = `${person}\0${iso}`;
      if (!grouped.has(key)) {
        grouped.set(key, { person, week: iso, days: 0, tasks: [], roles: new Set(), teamKeys: new Set(), entries: [] });
      }
      const bucket = grouped.get(key);
      bucket.days += days;
      bucket.entries.push(entry);
      bucket.roles.add(entry.role || '');
      bucket.teamKeys.add(entry.team || '');
      const label = personTaskLabel(entry);
      if (!bucket.tasks.includes(label)) bucket.tasks.push(label);
    }
  }
  const conflicts = [];
  for (const bucket of grouped.values()) {
    const tasks = new Set(bucket.entries.map((entry) => entry.task || ''));
    if (tasks.size < 2 || bucket.days <= 5) continue;
    const teamKeys = [...bucket.teamKeys].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ru'));
    conflicts.push({
      week: bucket.week,
      weekLabel: labels.get(bucket.week) || formatWeekLabel(bucket.week),
      person: bucket.person,
      days: bucket.days,
      tasks: bucket.tasks,
      roles: [...bucket.roles].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ru')),
      teamKeys,
      teams: teamKeys.map((key) => teamFull(teams, key)),
      suspicious: bucket.entries.length > 0 && bucket.entries.every((entry) => (entry.flags || []).includes('suspicious-copy')),
    });
  }
  conflicts.sort((a, b) => a.week.localeCompare(b.week) || b.days - a.days || a.person.localeCompare(b.person, 'ru'));
  return conflicts;
}

export function vacationConflicts(data = {}) {
  const labels = new Map((data.weeks || []).map((week) => [week.iso, week.label]));
  const byKey = new Map();
  for (const vacation of data.vacations || []) {
    if (!vacation || !vacation.person || !vacation.week) continue;
    const key = `${vacation.person}\0${vacation.week}`;
    if (!byKey.has(key)) {
      byKey.set(key, { person: vacation.person, week: vacation.week, sources: [] });
    }
    const source = vacation.raw || vacation.source || '';
    if (source && !byKey.get(key).sources.includes(source)) byKey.get(key).sources.push(source);
  }
  const conflicts = [];
  for (const vacation of byKey.values()) {
    const tasks = [];
    for (const entry of data.entries || []) {
      if (!entry.isPerson || entry.isNeed) continue;
      if (entry.resource !== vacation.person) continue;
      const value = entry.weeks && entry.weeks[vacation.week];
      if (!value || isVacation(value)) continue;
      const days = occupancyDays(value);
      if (days <= 0) continue;
      tasks.push({
        task: entry.task || '',
        role: entry.role || '',
        team: entry.team || '',
        days,
      });
    }
    if (!tasks.length) continue;
    conflicts.push({
      person: vacation.person,
      week: vacation.week,
      weekLabel: labels.get(vacation.week) || formatWeekLabel(vacation.week),
      tasks,
      source: vacation.sources.join('; '),
    });
  }
  conflicts.sort((a, b) => a.week.localeCompare(b.week) || a.person.localeCompare(b.person, 'ru'));
  return conflicts;
}

export function workAfterDeadline(data = {}) {
  const deadline = data.deadline || '';
  if (!deadline) return [];
  const labels = new Map((data.weeks || []).map((week) => [week.iso, week.label]));
  const items = [];
  for (const entry of data.entries || []) {
    if (entry.noCalendar) continue;
    const weeks = Object.entries(entry.weeks || {})
      .filter(([iso, value]) => iso > deadline && value && !isVacation(value) && occupancyDays(value) > 0)
      .map(([iso, value]) => ({
        week: iso,
        label: labels.get(iso) || formatWeekLabel(iso),
        days: occupancyDays(value),
      }));
    if (!weeks.length) continue;
    items.push({
      team: entry.team || '',
      task: entry.task || '',
      role: entry.role || '',
      resource: entry.resource || '',
      row: entry.row,
      weeks,
    });
  }
  items.sort((a, b) => a.weeks[0].week.localeCompare(b.weeks[0].week) || a.task.localeCompare(b.task, 'ru'));
  return items;
}

export function resourceNeeds(data = {}) {
  const labels = new Map((data.weeks || []).map((week) => [week.iso, week.label]));
  const grouped = new Map();
  for (const entry of data.entries || []) {
    const needed = entry.isNeed || /потребност/i.test(entry.resource || '');
    if (!needed) continue;
    for (const [iso, value] of Object.entries(entry.weeks || {})) {
      if (!value || isVacation(value)) continue;
      const key = `${iso}\0${entry.role || ''}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          week: iso,
          weekLabel: labels.get(iso) || formatWeekLabel(iso),
          role: entry.role || '',
          tasks: [],
          count: 0,
        });
      }
      const bucket = grouped.get(key);
      bucket.count += 1;
      const label = personTaskLabel(entry);
      if (!bucket.tasks.includes(label)) bucket.tasks.push(label);
    }
  }
  return [...grouped.values()].sort((a, b) => a.week.localeCompare(b.week) || a.role.localeCompare(b.role, 'ru'));
}

export function processTimeline(raw = {}) {
  const entries = Array.isArray(raw.entries) ? raw.entries : [];
  const teams = normalizeTeams(raw.teams, entries);
  const weeks = normalizeWeeks(raw.weeks, entries);
  const conflicts = [];
  const weekly = [];

  for (const week of weeks) {
    const hasWork = new Set();
    for (const entry of entries) {
      const value = entry.weeks && entry.weeks[week.iso];
      if (value && !isVacation(value)) {
        hasWork.add(`${entry.team}\0${entry.role || ''}`);
      }
    }

    const byRole = new Map();
    const counts = {};
    let total = 0;

    for (const entry of entries) {
      const value = entry.weeks && entry.weeks[week.iso];
      if (!value) continue;
      total += 1;
      const full = teamFull(teams, entry.team);
      counts[full] = (counts[full] || 0) + 1;
      const role = entry.role || '';
      if (!byRole.has(role)) {
        byRole.set(role, { teams: new Set(), tasks: [] });
      }
      const bucket = byRole.get(role);
      bucket.teams.add(full);
      if (isVacation(value) && hasWork.has(`${entry.team}\0${role}`)) continue;
      bucket.tasks.push(conflictTaskLabel(teams, entry));
    }

    const weekConflicts = [];
    for (const [role, info] of byRole) {
      if (info.teams.size < 2) continue;
      const teamList = [...info.teams].sort((a, b) => a.localeCompare(b, 'ru'));
      const conflict = {
        week: week.iso,
        weekLabel: week.label,
        role,
        teams: teamList,
        tasks: info.tasks,
      };
      conflicts.push(conflict);
      weekConflicts.push({ role, teams: teamList });
    }

    weekly.push({
      week: week.iso,
      weekLabel: week.label,
      total,
      counts,
      activeTeams: Object.keys(counts).sort((a, b) => a.localeCompare(b, 'ru')),
      conflicts: weekConflicts,
    });
  }

  const result = {
    generated: raw.generated || null,
    title: raw.title || null,
    teams,
    weeks,
    entries,
    conflicts,
    weekly,
  };
  if (raw.personMode) {
    result.personMode = true;
    result.deadline = raw.deadline || null;
    result.holidayWeeks = Array.isArray(raw.holidayWeeks) ? raw.holidayWeeks : [];
    result.vacations = Array.isArray(raw.vacations) ? raw.vacations : [];
    result.nameMerges = Array.isArray(raw.nameMerges) ? raw.nameMerges : [];
    result.notMerged = Array.isArray(raw.notMerged) ? raw.notMerged : [];
    result.unparsed = Array.isArray(raw.unparsed) ? raw.unparsed : [];
    result.personConflicts = personOverloads(result);
    result.vacationConflicts = vacationConflicts(result);
    result.afterDeadline = workAfterDeadline(result);
    result.needs = resourceNeeds(result);
  }
  return result;
}

export function roleMatrix(data) {
  const roles = [...new Set(data.entries.map((entry) => entry.role || ''))].sort((a, b) =>
    a.localeCompare(b, 'ru')
  );
  const rows = roles.map((role) => {
    const cells = data.weeks.map((week) => {
      const teams = new Set();
      let busy = 0;
      let vacation = 0;
      for (const entry of data.entries) {
        const value = entry.weeks && entry.weeks[week.iso];
        if (!value || (entry.role || '') !== role) continue;
        teams.add(teamFull(data.teams, entry.team));
        if (isVacation(value)) vacation += 1;
        else busy += 1;
      }
      return {
        week: week.iso,
        weekLabel: week.label,
        teams: [...teams].sort((a, b) => a.localeCompare(b, 'ru')),
        busy,
        vacation,
        conflict: teams.size >= 2,
      };
    });
    return { role, cells };
  });
  return rows;
}
