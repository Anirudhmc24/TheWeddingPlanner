import { describe, expect, it } from 'vitest';
import { safeHttpUrl, vendorMapsUrl } from './maps';

const base = { maps_url: null, address: null, city: null, name: 'Lotus Decor' };

describe('vendorMapsUrl', () => {
  it('prefers a saved http(s) URL', () => {
    expect(vendorMapsUrl({ ...base, maps_url: ' https://maps.app.goo.gl/x ' })).toBe('https://maps.app.goo.gl/x');
  });
  it('ignores non-http saved values (javascript: etc.)', () => {
    expect(vendorMapsUrl({ ...base, maps_url: 'javascript:alert(1)', city: 'Mysuru' })).toContain('google.com/maps/search');
  });
  it('builds a search URL from name, address and city', () => {
    const url = vendorMapsUrl({ ...base, address: '12 MG Road', city: 'Mysuru' });
    expect(url).toBe('https://www.google.com/maps/search/?api=1&query=Lotus%20Decor%2C%2012%20MG%20Road%2C%20Mysuru');
  });
  it('is null without any location data', () => {
    expect(vendorMapsUrl(base)).toBeNull();
  });
});

describe('safeHttpUrl', () => {
  it('adds https:// to bare domains and keeps http(s)', () => {
    expect(safeHttpUrl('lotus.example')).toBe('https://lotus.example/');
    expect(safeHttpUrl('http://a.example/x')).toBe('http://a.example/x');
  });
  it('rejects other schemes and empty values', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,hi')).toBeNull();
    expect(safeHttpUrl('   ')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});
