import { parseHitTarget } from '../src/backend/parseHitTarget.js';

describe('parseHitTarget', () => {
    test('strips leading @', () => {
        expect(parseHitTarget(['!reindeer', 'hit', '@Nair'])).toBe('Nair');
    });
    test('plain name passes through', () => {
        expect(parseHitTarget(['!reindeer', 'hit', 'nair'])).toBe('nair');
    });
    test('missing or empty target is null', () => {
        expect(parseHitTarget(['!reindeer', 'hit'])).toBeNull();
        expect(parseHitTarget(['!reindeer', 'hit', '@'])).toBeNull();
    });
});
