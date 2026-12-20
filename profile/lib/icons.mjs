import * as simpleIcons from 'simple-icons';

// Clean 24x24 fallback vector icons for slugs absent from simple-icons.
const CUSTOM_ICONS = {
  linkedin: {
    mode: 'fill',
    body: '<path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.124 2.062 2.062 0 0 1 0 4.124zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>'
  },
  portfolio: {
    mode: 'stroke',
    body: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'
  },
  email: {
    mode: 'stroke',
    body: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'
  }
};

function slugToExportName(slug) {
  const clean = String(slug || '').replace(/[^a-zA-Z0-9]/g, '');
  if (!clean) return '';
  return 'si' + clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export function renderIconSvg(slug, { x = 0, y = 0, size = 24, color = '#10251D' } = {}) {
  const exportName = slugToExportName(slug);
  const icon = simpleIcons[exportName];
  if (icon && icon.path) {
    const scale = (size / 24).toFixed(4);
    return `<g transform="translate(${x} ${y}) scale(${scale})"><path d="${icon.path}" fill="${color}"/></g>`;
  }

  const custom = CUSTOM_ICONS[String(slug || '').toLowerCase()];
  if (custom) {
    const scale = (size / 24).toFixed(4);
    if (custom.mode === 'fill') {
      return `<g transform="translate(${x} ${y}) scale(${scale})" fill="${color}">${custom.body}</g>`;
    }
    return `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${custom.body}</g>`;
  }

  // Fallback geometric node icon
  const scale = (size / 24).toFixed(4);
  return `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="12" cy="12" r="2.5"/></g>`;
}
