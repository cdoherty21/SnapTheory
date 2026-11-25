import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveTeam, understandBet, playerIndex, matchupLabel, standardSelection } from '../public/js/bet-understand.js';
import { normalizeTeamChoice, parseBet } from '../public/js/tracker-grade.js';

const players = playerIndex(JSON.parse(fs.readFileSync(new URL('../public/data/players-free.json', import.meta.url))).players);

test('every way of typing Seattle becomes SEA', () => {
  for (const t of ['seatle', 'SEA', 'seehawks', 'Seattle', 'Seattle Seahawks', 'hawks', 'seahawk']) assert.equal(resolveTeam(t), 'SEA', t);
  assert.equal(normalizeTeamChoice('seatle'), 'SEA');
});

test('nicknames, slang, other sites\' codes and typos resolve; ambiguous text does not', () => {
  const cases = { niners: 'SF', '49ers': 'SF', jags: 'JAX', JAC: 'JAX', LAR: 'LA', WSH: 'WAS', commanders: 'WAS', bucs: 'TB', philly: 'PHI',
    cowbys: 'DAL', pakers: 'GB', chargres: 'LAC', 'new york giants': 'NYG', 'kansas city chiefs': 'KC', pats: 'NE', vegas: 'LV' };
  for (const [t, code] of Object.entries(cases)) assert.equal(resolveTeam(t), code, t);
  for (const t of ['ny', 'new york', 'los angeles', 'xyz', '']) assert.equal(resolveTeam(t), null, t);
});

test('whole bets typed loosely come out in one standard form', () => {
  const r = (t) => understandBet(t, { players });
  assert.deepEqual(['SEA -3.5', 'spread', -110, 50, 'LA'], ((x) => [x.selection, x.market, x.odds, x.stake, x.opponent])(r('seehawks -3.5 -110 vs rams $50')));
  assert.equal(r('hawks +3').selection, 'SEA +3');
  assert.equal(r('Bills ML +120').selection, 'BUF ML');
  assert.equal(r('bills to win').selection, 'BUF ML');
  assert.equal(r('Dolphins pk').selection, 'MIA +0');
  assert.equal(r('o47.5').selection, 'Over 47.5');
  const t = r('kc @ sea under 47.5 for $25');
  assert.deepEqual([t.selection, t.away, t.home, t.stake], ['Under 47.5', 'KC', 'SEA', 25]);
  assert.equal(r('josh alen o 245.5 pass yds -115').selection, 'Josh Allen Over 245.5 Passing Yards');
  assert.equal(r('kelce over 5.5 receptions').selection, 'Travis Kelce Over 5.5 Receptions');
});

test('standard text is what the grader reads, and the matchup reads away v home', () => {
  assert.equal(parseBet('SEA -3.5', 'spread').team, 'SEA');
  assert.equal(parseBet('SEA ML', 'moneyline').team, 'SEA');
  assert.equal(parseBet('Over 47.5', 'total').line, 47.5);
  assert.equal(parseBet('Josh Allen Over 245.5 Passing Yards', 'player_prop').stat, 'py');
  assert.equal(matchupLabel('KC', 'SEA'), 'KC v SEA');
  assert.equal(standardSelection('seehawks -3.5', 'spread', players), 'SEA -3.5');
  assert.equal(standardSelection('Bills ML and over 45', 'parlay', players), 'Bills ML and over 45', 'parlays are left as typed');
});

test('glued text and phone minus signs are read; part-game bets are never rewritten', () => {
  assert.equal(understandBet('CIN-2.5 -250 v was', {}).selection, 'CIN -2.5');
  assert.equal(understandBet('CIN-2.5 -250 v was', {}).odds, -250);
  assert.equal(understandBet('cin −2.5 –250 v was', {}).selection, 'CIN -2.5');
  assert.equal(understandBet('49ers ml', {}).selection, 'SF ML');
  for (const t of ['Bills ML first half', 'Bills -3.5 1H', 'Bills ML live', 'Bills -3.5 or Dolphins', 'KC alt -10.5']) assert.equal(understandBet(t, {}).selection, undefined, t);
});

test('sloppy player props: misspelled names, over/under and stats, stat taken from position', () => {
  const r = (t) => understandBet(t, { players });
  assert.equal(r('joe birtow imder 300 passing').selection, 'Joe Burrow Under 300 Passing Yards');
  assert.equal(r('burrow u300').selection, 'Joe Burrow Under 300 Passing Yards');
  assert.equal(r('jamarr chase over 80 recieving').selection, "Ja'Marr Chase Over 80 Receiving Yards");
  assert.equal(r('amon-ra o 6.5 catches').selection, 'Amon-Ra St. Brown Over 6.5 Receptions');
  assert.equal(r('derrick henry over 85.5').selection, 'Derrick Henry Over 85.5 Rushing Yards');
  assert.match(r('henry over 85.5').notes.join(' '), /Which one/, 'a shared last name is asked, not guessed');
  assert.equal(r('Under 300').market, 'player_prop', '300 is not a game total');
});

test('parlays, teasers and round robins are read leg by leg', async () => {
  const { understandLegs } = await import('../public/js/bet-understand.js');
  assert.equal(understandLegs('parlay: bills ml, kc -3, josh allen o245.5 pass yds', { players }).selection, 'Parlay (3): BUF ML + KC -3 + Josh Allen Over 245.5 Passing Yards');
  assert.equal(understandLegs('6pt teaser chiefs -1.5 + eagles +8', { players }).selection, 'Teaser (2): KC -1.5 + PHI +8');
  assert.equal(understandLegs('round robin by 2s bills ml, lions ml, ravens ml', { players }).kind, 'round_robin');
});
