import { describe, expect, it } from 'vitest';
import { exclusiveSelection } from '../src/extension/exclusiveSelection';

const exclusive = ['Auto', 'All'];

describe('exclusiveSelection', () => {
  it.each([
    ['picking All drops Auto', ['Auto'], ['Auto', 'All'], ['All']],
    ['picking Auto drops the refs', ['main', 'dev'], ['main', 'dev', 'Auto'], ['Auto']],
    ['picking a ref drops All', ['All'], ['All', 'main'], ['main']],
    ['picking a ref keeps the other refs', ['main'], ['main', 'dev'], ['main', 'dev']],
    ['an unchanged selection keeps Auto', ['Auto'], ['Auto'], ['Auto']],
  ])('%s', (_, previous, selection, expected) => {
    expect(exclusiveSelection(previous, selection, exclusive)).toEqual(expected);
  });
});
