// The colours of a result, for the places that can't read a CSS variable: the badge is an
// SVG on somebody else's page, and a tier is only known when the page is written.
//
// The values are the tier tokens of _brand.ts. design-md.test.js fails when they differ.

export type Tier = 'Clean' | 'Mild' | 'Heavy';

// The tier of a design score from 0 to 100, lower is cleaner. Same bands as the engine.
export function tierFor(score: number): Tier {
  const s = Math.max(0, Math.min(100, Number(score) || 0));
  if (s >= 28) return 'Heavy';
  if (s >= 10) return 'Mild';
  return 'Clean';
}

// For fills: dots, bars and the badge.
export function tierFill(tier: string): string {
  switch (tier) {
    case 'Clean':
      return '#1FA85E';
    case 'Mild':
      return '#D89A2E';
    case 'Heavy':
      return '#C9402E';
    default:
      return '#6E6F63';
  }
}

// For words: at least 5.8:1 on every light ground we have.
export function tierText(tier: string): string {
  switch (tier) {
    case 'Clean':
      return '#0E6B3A';
    case 'Mild':
      return '#78520A';
    case 'Heavy':
      return '#A83223';
    default:
      return '#565750';
  }
}

// The badge: a dark left half, and a right half in the colour of the tier.
export function badgeColors(tier: string): { bg: string; ink: string } {
  switch (tier) {
    case 'Clean':
      return { bg: '#1FA85E', ink: '#0A2A18' };
    case 'Mild':
      return { bg: '#D89A2E', ink: '#3A2705' };
    case 'Heavy':
      return { bg: '#C9402E', ink: '#FFFFFF' };
    default:
      return { bg: '#6E6F63', ink: '#F4F5F2' };
  }
}

// The score against a site's own DESIGN.md: higher is better, Aligned from 80, Drifting
// from 50, Off-system below that. Grey when the site has no such file.
export function systemAxisColor(score: number | null | undefined): string {
  if (score == null) return tierText('');
  const s = Number(score) || 0;
  return tierText(s >= 80 ? 'Clean' : s >= 50 ? 'Mild' : 'Heavy');
}
