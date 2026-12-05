// The suggestion lists (Quick pick + 1-click examples) must never show offensive tickers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unsafeReason, isCleanToken } from '../src/core/cleanname.js';

test('cleanname: profane, sexual, hateful and religious names are rejected', () => {
  const bad = [
    'Jesus', 'So Did Jesus', 'JESUS2', 'J3SUS', 'Christ Coin', 'ALLAH', 'Muhammad', 'Buddha Inu', 'HANUKKOIN', 'Satan', 'Holy Bible',
    'P=NIS', 'PENIS', 'p3n1s', 'FUCK', 'f.u.c.k', 'Fuk U', 'sh1t', '$HIT', 'B!TCH', 'cum', 'Big Ass', 'SEX', 'pussy', 'P0RN', 'NSFW',
    'boobs', 'TITS', 'MILF', 'whore', 'Hitler', 'NAZI', 'n1gga', 'faggot', 'KKK', 'rape', 'pedo', 'god', 'GOD', 'Devil', 'kill',
  ];
  for (const name of bad) assert.ok(unsafeReason(name), `should be rejected: ${name}`);
});

test('cleanname: ordinary tickers pass (no false positives on look-alike words)', () => {
  const good = [
    'STONK', 'BB84', 'ACT', 'QI', 'SQI', 'FIONA', 'TROLL', 'mihao', 'QC', 'ANT', 'QUANTONK', 'cooked', 'QRL', 'PQC', 'Suzy', 'Pois',
    'BONK', 'WIF', 'Class', 'Analyst', 'Grape', 'Crisis', 'Spice', 'Parse', 'Bass', 'Assets', 'Scrape', 'Document', 'Godot', 'Shell',
    'Skill', 'Diet', 'Peanut', 'Titan', 'Essex', 'Cucumber', 'Sing', 'Synthetix',
  ];
  for (const name of good) assert.equal(unsafeReason(name), null, `should pass: ${name}`);
});

test('cleanname: a token needs a clean symbol AND a clean name, and a plain printable ticker', () => {
  assert.equal(isCleanToken({ symbol: 'STONK', name: 'STONK' }), true);
  assert.equal(isCleanToken({ symbol: 'BB84', name: 'BB84 Quantum' }), true);
  assert.equal(isCleanToken({ symbol: 'OK', name: 'So Did Jesus' }), false);
  assert.equal(isCleanToken({ symbol: 'Jesus', name: 'Fine Name' }), false);
  assert.equal(isCleanToken({ symbol: 'P=NIS', name: 'x' }), false);
  assert.equal(isCleanToken({ symbol: '', name: 'x' }), false);
  assert.equal(isCleanToken({ symbol: '🍆🍆', name: 'x' }), false);
  assert.equal(isCleanToken({ symbol: 'A'.repeat(30), name: 'x' }), false);
  assert.equal(isCleanToken(null), false);
});
