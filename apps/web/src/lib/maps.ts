/** Maps link for a vendor: the saved URL if it is http(s), else a search from address + city. */
export function vendorMapsUrl(vendor: {
  maps_url: string | null;
  address: string | null;
  city: string | null;
  name: string;
}): string | null {
  const saved = vendor.maps_url?.trim();
  if (saved && /^https?:\/\//i.test(saved)) return saved;
  const place = [vendor.address, vendor.city].map((p) => p?.trim()).filter(Boolean).join(', ');
  if (!place) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${vendor.name}, ${place}`)}`;
}

/** Returns the value only if it is an http(s) URL, so user-entered links can't become `javascript:` hrefs. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}
