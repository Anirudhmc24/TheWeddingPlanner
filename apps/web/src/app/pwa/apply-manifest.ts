/** Points the page's manifest link at `href`, creating or removing the link as needed. */
export function applyManifest(href: string | null): void {
  const existing = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (href === null) {
    existing?.remove();
    return;
  }
  if (existing?.getAttribute('href') === href) return;
  const link = existing ?? document.createElement('link');
  link.rel = 'manifest';
  link.setAttribute('href', href);
  if (!existing) document.head.append(link);
}
