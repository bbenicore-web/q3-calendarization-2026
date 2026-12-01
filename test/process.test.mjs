import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { processTimeline, truncateTask, isVacation } from '../process.js';

const original = JSON.parse(readFileSync(new URL('../data.json', import.meta.url), 'utf8'));

test('truncateTask keeps 45 characters including trailing space', () => {
  const task = '№6 ГЕО у детей: Создание бесплатной подписки Радар+Мегасемья для детского профиля';
  assert.equal(truncateTask(task).length, 45);
  assert.equal(truncateTask('5G турбо'), '5G турбо');
});

test('isVacation detects отпуск cells', () => {
  assert.equal(isVacation('отпуск'), true);
  assert.equal(isVacation('отпуск QA'), true);
  assert.equal(isVacation('QA'), false);
});

test('processTimeline matches precomputed conflicts and weekly from data.json', () => {
  const processed = processTimeline({
    generated: original.generated,
    teams: original.teams,
    weeks: original.weeks,
    entries: original.entries,
  });

  assert.equal(processed.conflicts.length, original.conflicts.length);
  assert.deepEqual(processed.conflicts, original.conflicts);
  assert.equal(processed.weekly.length, original.weekly.length);
  assert.deepEqual(processed.weekly, original.weekly);
});

test('processTimeline infers weeks and team colors from entries', () => {
  const processed = processTimeline({
    entries: [
      {
        team: 'Alpha',
        task: 'One',
        resource: 'Ann',
        role: 'FE',
        weeks: { '2026-08-10': 'FE' },
      },
      {
        team: 'Beta',
        task: 'Two',
        resource: 'Bob',
        role: 'FE',
        weeks: { '2026-08-10': 'FE', '2026-08-17': 'FE' },
      },
    ],
  });

  assert.equal(processed.weeks.length, 2);
  assert.equal(processed.weeks[0].label, '10.08');
  assert.equal(processed.teams.Alpha.full, 'Alpha');
  assert.ok(processed.teams.Alpha.color);
  assert.equal(processed.conflicts.length, 1);
  assert.equal(processed.conflicts[0].role, 'FE');
  assert.deepEqual(processed.conflicts[0].teams, ['Alpha', 'Beta']);
  assert.equal(processed.weekly[0].total, 2);
  assert.equal(processed.weekly[1].total, 1);
});

test('h2-2026 timeline processes with expected teams and week span', () => {
  const raw = JSON.parse(readFileSync(new URL('../data-h2-2026.json', import.meta.url), 'utf8'));
  const processed = processTimeline(raw);
  assert.deepEqual(Object.keys(processed.teams), ['Монетизация', 'ДИ', 'ДГП', 'МегаИнтернет', 'Тарифы']);
  assert.equal(processed.teams.Тарифы.full, 'Тарифы');
  assert.equal(processed.weeks[0].iso, '2026-06-29');
  assert.ok(processed.weeks.at(-1).iso >= '2026-12-01');
  assert.ok(processed.weeks.at(-1).iso <= '2026-12-28');
  assert.ok(processed.entries.every((entry) => Object.keys(entry.weeks).every((iso) => iso <= '2026-12-28')));
  assert.ok(processed.entries.length > 100);
  assert.ok(processed.conflicts.length > 0);
  const roles = new Set(processed.entries.map((entry) => entry.role));
  for (const role of ['Дизайн', 'SA', 'BE', 'FE', 'QA']) {
    assert.ok(roles.has(role), `missing role ${role}`);
  }
});

test('published catalog has current teams including Тарифы and no Роуминг/VAS', () => {
  const catalog = JSON.parse(readFileSync(new URL('../timelines.json', import.meta.url), 'utf8'));
  assert.equal(catalog.default, 'h2-2026');
  assert.equal(catalog.timelines.length, 2);
  assert.equal(catalog.timelines[0].file, 'data-h2-2026.json');
  assert.equal(catalog.timelines[1].id, 'origa-2026');
  assert.equal(catalog.timelines[1].file, 'data-origa-2026.json');
  const labels = JSON.stringify(catalog);
  assert.equal(/роуминг|VAS|Ева/i.test(labels), false);

  const raw = JSON.parse(readFileSync(new URL('../data-h2-2026.json', import.meta.url), 'utf8'));
  const names = [...Object.keys(raw.teams), ...Object.values(raw.teams).map((team) => team.full)];
  assert.ok(names.includes('Тарифы'));
  assert.equal(names.some((name) => /роуминг|VAS/i.test(name)), false);
  assert.equal(names.some((name) => /^Ева$/i.test(name)), false);
});

test('Tariffs people keep QA / PO / SA specialties', () => {
  const raw = JSON.parse(readFileSync(new URL('../data-h2-2026.json', import.meta.url), 'utf8'));
  const rows = raw.entries.filter((entry) => entry.team === 'Тарифы');
  const byPerson = (needle) => rows.filter((entry) => (entry.resource || '').toLowerCase().includes(needle));

  const shlotgauer = byPerson('шлотгауэр');
  assert.ok(shlotgauer.length > 0);
  assert.ok(shlotgauer.every((entry) => entry.role === 'QA'));

  const zhogina = byPerson('жогина');
  assert.ok(zhogina.length > 0);
  assert.ok(zhogina.every((entry) => entry.role === 'PO'));

  const merzlikin = byPerson('мерзликин');
  assert.ok(merzlikin.length > 0);
  assert.ok(merzlikin.every((entry) => entry.role === 'SA'));
  assert.ok(merzlikin.every((entry) => entry.resource === 'Мерзликин Антон'));

  const names = [...new Set(rows.map((entry) => entry.resource))];
  assert.equal(names.some((name) => name === 'Шлогауэр' || name === 'Касенко' || name === 'САвлук'), false);
  assert.ok(names.includes('Шлотгауэр Иван'));
  assert.ok(names.includes('Косенко Данил'));
  assert.ok(names.includes('Савлук Богдан'));
  assert.ok(names.includes('Жогина Екатерина'));
});
