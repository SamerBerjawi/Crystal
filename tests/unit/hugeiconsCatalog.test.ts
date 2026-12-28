import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatHugeiconLabel,
  normalizeIconKey,
  searchHugeiconNames,
  shardForIconName,
  stemIconToken,
} from '../../utils/hugeiconsCatalog';

const SAMPLE_NAMES = [
  'Airplane01',
  'Anchor',
  'Bank',
  'Bicycle',
  'Boat',
  'Bus01',
  'CargoShip',
  'Car01',
  'Coffee01',
  'CoffeeBeans',
  'FerryBoat',
  'Sailboat',
  'SailboatCoastal',
  'SailboatOffshore',
  'Ship',
  'Train01',
  'Train02',
];

test('formatHugeiconLabel turns PascalCase Hugeicons names into readable labels', () => {
  assert.equal(formatHugeiconLabel('FerryBoat'), 'Ferry Boat');
  assert.equal(formatHugeiconLabel('AirplaneTakeOff01'), 'Airplane Take Off 01');
  assert.equal(formatHugeiconLabel('QrCode01Icon'), 'Qr Code 01');
  assert.equal(formatHugeiconLabel('Boat'), 'Boat');
});

test('stemIconToken handles common plurals including ferries', () => {
  assert.equal(stemIconToken('ferries'), 'ferry');
  assert.equal(stemIconToken('boats'), 'boat');
  assert.equal(stemIconToken('buses'), 'bus');
  assert.equal(stemIconToken('watches'), 'watch');
  assert.equal(stemIconToken('groceries'), 'grocery');
  assert.equal(stemIconToken('gas'), 'gas');
  assert.equal(stemIconToken('bus'), 'bus');
});

test('searchHugeiconNames finds FerryBoat for ferry and ferries and ranks exact matches first', () => {
  assert.deepEqual(searchHugeiconNames(SAMPLE_NAMES, 'ferry').items, ['FerryBoat']);
  assert.deepEqual(searchHugeiconNames(SAMPLE_NAMES, 'ferries').items, ['FerryBoat']);
  assert.deepEqual(searchHugeiconNames(SAMPLE_NAMES, 'ferry boat').items, ['FerryBoat']);

  const boats = searchHugeiconNames(SAMPLE_NAMES, 'boats');
  assert.equal(boats.items[0], 'Boat');
  assert.ok(boats.items.includes('FerryBoat'));
  assert.ok(boats.items.includes('Sailboat'));
});

test('searchHugeiconNames respects limit and exclude set', () => {
  const result = searchHugeiconNames(SAMPLE_NAMES, 'boat', {
    limit: 2,
    exclude: new Set(['boat']),
  });
  assert.equal(result.items.length, 2);
  assert.equal(result.total, 4);
  assert.ok(!result.items.includes('Boat'));
});

test('shardForIconName and normalizeIconKey normalize consistently', () => {
  assert.equal(shardForIconName('FerryBoat'), 'f');
  assert.equal(shardForIconName('ferry-boat'), 'f');
  assert.equal(shardForIconName('3D'), '_');
  assert.equal(normalizeIconKey('FerryBoat'), 'ferryboat');
  assert.equal(normalizeIconKey('FerryBoatIcon'), 'ferryboat');
  assert.equal(normalizeIconKey('ferry-boat'), 'ferryboat');
});
