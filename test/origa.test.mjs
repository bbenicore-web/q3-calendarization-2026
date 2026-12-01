import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { anonymizeTimeline } from '../anon.js';
import { processTimeline, taskGroup } from '../process.js';

const origa = JSON.parse(readFileSync(new URL('../data-origa-2026.json', import.meta.url), 'utf8'));
const h2 = JSON.parse(readFileSync(new URL('../data-h2-2026.json', import.meta.url), 'utf8'));

function tasksOf(conflict) {
  return conflict.tasks.join('\n');
}

test('h2 timeline keeps role conflicts and does not enter person mode', () => {
  const processed = processTimeline(h2);
  assert.equal(processed.personMode, undefined);
  assert.equal(processed.personConflicts, undefined);
  assert.ok(processed.conflicts.length > 0);
});

test('origa overloads are people on 2+ tasks in a week, above 5 person-days', () => {
  const processed = processTimeline(origa);
  assert.equal(processed.personMode, true);
  assert.equal(origa.deadline, '2027-02-19');
  assert.deepEqual(origa.holidayWeeks, ['2027-01-04']);
  assert.ok(Array.isArray(processed.conflicts));

  const merzlikin = processed.personConflicts.find(
    (conflict) => conflict.person === 'Антон Мерзликин' && conflict.week === '2026-10-12'
  );
  assert.ok(merzlikin);
  assert.equal(merzlikin.days, 25);
  assert.equal(merzlikin.tasks.length, 5);
  assert.match(tasksOf(merzlikin), /1\.1 Сайт/);
  assert.match(tasksOf(merzlikin), /2\.6 НоваякКарточка/);

  const kalinkin = processed.personConflicts.find(
    (conflict) => conflict.person === 'Антон Калинкин' && conflict.week === '2026-11-30'
  );
  assert.ok(kalinkin);
  assert.equal(kalinkin.tasks.length, 4);
  assert.equal(kalinkin.days, 20);
  assert.match(tasksOf(kalinkin), /дСИМ/);

  assert.equal(processed.personConflicts.some((conflict) => conflict.week === '2027-01-04'), false);
  assert.ok(processed.personConflicts.every((conflict) => conflict.days > 5));
  assert.ok(processed.personConflicts.every((conflict) => conflict.tasks.length >= 2));
});

test('origa vacation conflicts catch work during a person vacation week', () => {
  const processed = processTimeline(origa);
  const nikita = processed.vacationConflicts
    .filter((conflict) => conflict.person === 'Никита К')
    .map((conflict) => conflict.week)
    .sort();
  assert.deepEqual(nikita, ['2026-10-26', '2026-11-02']);

  const bogdan = processed.vacationConflicts.find(
    (conflict) => conflict.person === 'Богдан С' && conflict.week === '2026-12-14'
  );
  assert.ok(bogdan);
  assert.ok(bogdan.tasks.some((task) => task.task.includes('зимний репрайс')));

  const idle = processed.vacationConflicts.find(
    (conflict) => conflict.person === 'Катя Ж'
  );
  assert.equal(idle, undefined);
});

test('origa lists occupancy after the 19.02.2027 deadline', () => {
  const processed = processTimeline(origa);
  assert.equal(processed.afterDeadline.length, 1);
  const item = processed.afterDeadline[0];
  assert.equal(item.resource, 'Ваня');
  assert.equal(item.role, 'QA');
  assert.match(item.task, /2\.3 Деталка/);
  assert.deepEqual(item.weeks.map((week) => week.week), ['2027-02-22', '2027-03-01']);
});

test('origa needs, swapped autoprod roles, suspicious copy and undated landing', () => {
  const processed = processTimeline(origa);
  const need = processed.needs.find(
    (item) => item.role === 'FE' && item.week === '2026-12-07' && item.tasks.some((task) => task.includes('Потребность FE') || task.includes('3.1'))
  );
  assert.ok(need);

  const autoprod = origa.entries.filter((entry) => entry.task === 'Новые автопроды' && entry.flags.includes('swapped-be-fe'));
  const byRole = Object.fromEntries(autoprod.map((entry) => [entry.role, entry.resource]));
  assert.equal(byRole.BE, 'Паша У');
  assert.equal(byRole.FE, 'Богдан С');

  const copies = origa.entries.filter((entry) => entry.flags.includes('suspicious-copy'));
  assert.equal(copies.length, 5);
  assert.ok(copies.every((entry) => entry.resource === 'Миша Б'));
  const suspicious = processed.personConflicts.filter(
    (conflict) => conflict.person === 'Миша Б' && conflict.suspicious
  );
  assert.ok(suspicious.length >= 2);

  const landing = origa.entries.filter((entry) => entry.task === 'Лендинг Мегасил');
  assert.equal(landing.length, 5);
  assert.ok(landing.every((entry) => entry.noCalendar && Object.keys(entry.weeks).length === 0));
  assert.equal(origa.unparsed.length, 0);
});

test('origa name merges keep Vova apart from Aksenov and flag day-count mismatches', () => {
  const resources = new Set(origa.entries.map((entry) => entry.resource));
  assert.ok(resources.has('Вова'));
  assert.ok(resources.has('Владимир Аксенов'));
  const merges = Object.fromEntries(origa.nameMerges.map((item) => [item.canonical, item.seen]));
  assert.ok(merges['Паша У'].includes('ПашаУ'));
  assert.ok(merges['Антон Мерзликин'].includes('АнтонМ'));
  assert.ok(merges['Никита К'].includes('Никита'));
  assert.ok(merges['Миша Б'].includes('Миша'));
  assert.ok(merges['Миша'].includes('Миша'));
  assert.equal(merges['Вова'].includes('Владимир Аксенов'), false);

  const card = origa.entries.find((entry) => entry.row === 3);
  assert.equal(card.resource, 'Антон Мерзликин');
  assert.equal(card.declaredDays, 2);
  assert.equal(card.paintedDays, 5);
  assert.equal(card.daysMismatch, true);
});

test('origa groups tasks by file numbering and omits team names from person labels', () => {
  assert.equal(taskGroup('1.4 ЛК. Смена ТП — витрина').label, '1.x');
  assert.equal(taskGroup('2.1.1 Деталка. Цена и пречек').number, '2.1.1');
  assert.equal(taskGroup('2.1.1 Деталка. Цена и пречек').label, '2.x');
  assert.equal(taskGroup('3.5 Управление МегаКино в составе Комбо Мегасил').label, '3.x');
  assert.equal(taskGroup('Лендинг Мегасил').label, 'Без номера');
  assert.ok(taskGroup('1.2 Сайт').order < taskGroup('2.1 Деталка').order);
  assert.ok(taskGroup('2.1 Деталка').number.localeCompare(taskGroup('2.1.1 Деталка').number, 'ru', { numeric: true }) < 0);

  const processed = processTimeline(origa);
  const labels = [
    ...processed.personConflicts.flatMap((conflict) => conflict.tasks),
    ...processed.needs.flatMap((item) => item.tasks),
  ].join('\n');
  for (const name of ['[Тарифы]', '[Монетизация]', '[Ева]', '[МегаИнтернет]', '[Exstra', '[Домашний', '[Контент]']) {
    assert.equal(labels.includes(name), false, name);
  }
  assert.match(labels, /1\.1 Сайт/);
});

test('origa tasks come only from the workbook task column', () => {
  const sections = [
    'САЙТ',
    'Активация Сим',
    'ЛК',
    'T&B текущей абон базы',
    'Клонирование Тарифа',
    'Команда Монетизация (займ ресурса)',
  ];
  const shown = [...new Set(origa.entries.map((entry) => entry.task))];
  assert.deepEqual(origa.droppedTasks, []);
  assert.ok(origa.sourceTasks.length >= shown.length);
  for (const task of shown) {
    assert.ok(origa.sourceTasks.includes(task), task);
  }
  for (const section of sections) {
    assert.equal(shown.includes(section), false, section);
    assert.equal(origa.sourceTasks.includes(section), false, section);
  }
  const keys = origa.entries.map((entry) => `${entry.row}|${entry.role}|${entry.resource}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(shown.includes('4.1 T&B текущей абон базы'), false);
  assert.equal(shown.includes('Перенос остатков др оператора'), false);
  assert.ok(origa.sourceTasks.includes('4.1 T&B текущей абон базы'));
  assert.ok(origa.sourceTasks.includes('Перенос остатков др оператора'));
  assert.ok(origa.sourceTasks.includes('1.1 Сайт. Главная, каталог — карточка тарифа'));
});

test('anonymized origa timeline drops personal names', () => {
  const anon = anonymizeTimeline(origa);
  assert.equal(anon.personMode, false);
  assert.deepEqual(anon.vacations, []);
  assert.deepEqual(anon.nameMerges, []);
  const blob = JSON.stringify({
    entries: anon.entries,
    vacations: anon.vacations,
    nameMerges: anon.nameMerges,
    blankRows: anon.blankRows,
    parseNotes: anon.parseNotes,
    notMerged: anon.notMerged,
  });
  for (const name of ['Калинкин', 'Мерзликин', 'Никита', 'Паша', 'Жогина', 'Богдан', 'B2CPROD']) {
    assert.equal(blob.includes(name), false, name);
  }
  assert.ok(anon.entries.every((entry) => entry.task === 'задача'));
});
