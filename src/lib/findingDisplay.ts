import type { FindingRecord } from './types';

function cleanRuleTitle(title: string): string {
  return title
    .replace(/\s*\((?:DEFAULT|REQUIRED|OPTIONAL)\)\s*$/i, '')
    .trim();
}

function firstTagFromExcerpt(excerpt: string): string {
  const m = excerpt.trim().match(/^<([A-Za-z0-9_.-]+)/);
  return m ? m[1].toLowerCase() : '';
}

function extractCssSelector(excerpt: string): string {
  const m = excerpt.trim().match(/^([^{;\n]+)\{/);
  return m ? m[1].trim() : '';
}

function extractPxValue(item: FindingRecord): string {
  const m =
    item.observedResult.match(/\b(\d+(?:\.\d+)?px)\b/) ||
    item.description.match(/\b(\d+(?:\.\d+)?px)\b/);
  return m ? m[1] : '';
}

function extractFontName(item: FindingRecord): string {
  const m =
    item.description.match(/Font family "([^"]+)"/i) ||
    item.observedResult.match(/"([^"]+)"/);
  return m ? m[1] : '';
}

export function getFindingTitle(item: FindingRecord): string {
  const desc = item.description.toLowerCase();
  const obs = item.observedResult.toLowerCase();
  const excerpt = item.evidenceExcerpt || '';
  const tag = firstTagFromExcerpt(excerpt);
  const titleLower = item.ruleTitle.toLowerCase();

  if (item.category === 'Motion & Polish') {
    return cleanRuleTitle(item.ruleTitle);
  }

  // Generic AI tells: name the exact tell instead of repeating "Avoid generic AI visual tells"
  if (item.category === 'Generic AI Patterns' || titleLower.includes('generic ai')) {
    if (item.observedResult.trim()) return item.observedResult.trim();
  }

  // Off-grid spacing: name exact pixel value + selector/source
  if (item.category === 'Spacing' && item.verificationStatus !== 'Passed') {
    const px = extractPxValue(item);
    const sel = extractCssSelector(excerpt);
    if (px && sel) return `Off-grid ${px} spacing in ${sel}`;
    if (px) return `Off-grid ${px} spacing`;
  }

  // Small interactive targets: name the compact classes or button
  if (
    titleLower.includes('tap target') ||
    desc.includes('44px') ||
    obs.includes('compact tailwind size')
  ) {
    const cls = excerpt.match(/\b((?:h|w|p)-[0-9.]+(?:\s+(?:h|w|p)-[0-9.]+)?)/);
    return cls ? `Compact button target (${cls[1]})` : 'Button smaller than 44px tap target';
  }

  // Input font size < 16px
  if (titleLower.includes('16px') || desc.includes('16px')) {
    const cls = excerpt.match(/\b(text-(?:xs|sm|\[1[0-5]px\]))/);
    const fieldName = tag || 'input';
    return cls ? `${fieldName} text too small (${cls[1]})` : `${fieldName} font smaller than 16px`;
  }

  // Interactive controls missing accessible name
  if (
    desc.includes('form control has no id') ||
    obs.includes('missing id / aria-label') ||
    ['input', 'select', 'textarea'].includes(tag)
  ) {
    const typeMatch = excerpt.match(/\btype\s*=\s*["']([a-zA-Z0-9_-]+)["']/);
    const kind =
      tag === 'select'
        ? 'Select field'
        : tag === 'textarea'
          ? 'Text area'
          : typeMatch && typeMatch[1] !== 'text'
            ? `${typeMatch[1][0].toUpperCase()}${typeMatch[1].slice(1)} input`
            : 'Form input';
    return `${kind} has no accessible label`;
  }

  if (desc.includes('icon-only button') || obs.includes('icon button')) {
    return 'Icon button has no accessible label';
  }

  if (desc.includes('jetpack compose iconbutton')) {
    return 'Compose IconButton has no description';
  }

  // Images missing alt
  if (desc.includes('<img> element is missing an alt') || obs.includes('missing alt')) {
    return 'Image has no alt description';
  }

  // Contrast failures
  if (item.category === 'Color & Contrast' && item.verificationStatus === 'Failed') {
    const sel = extractCssSelector(excerpt);
    const ratio = item.observedResult.match(/([\d.]+:1)/);
    if (sel && ratio) return `Low contrast on ${sel} (${ratio[1]})`;
    if (ratio) return `Low text contrast (${ratio[1]})`;
  }

  // Loaded-but-unused font
  if (titleLower.includes('unused font') || desc.includes('does not appear in any font-family')) {
    const font = extractFontName(item);
    return font ? `Loaded font "${font}" is unused` : 'Loaded webfont is unused';
  }

  // Deep nesting
  if (desc.includes('nested <div> depth')) {
    const levels = desc.match(/(\d+)\s+levels/);
    return levels ? `Deep container nesting (${levels[1]} levels)` : 'Deep container nesting';
  }

  // Clickable div/span
  if (desc.includes('clickable <div') || desc.includes('clickable <span') || desc.includes('non-semantic <')) {
    const elTag = tag || 'div';
    return desc.includes('interactive child')
      ? `Clickable <${elTag}> wraps another control`
      : `Clickable <${elTag}> is not keyboard accessible`;
  }

  // Backdrop escape
  if (desc.includes('click-outside backdrop') && item.verificationStatus === 'Failed') {
    return 'Backdrop ignores the Escape key';
  }

  // Border radius / color / token summaries
  if (titleLower.includes('border-radius') && item.verificationStatus !== 'Passed') {
    const count = desc.match(/(\d+)\s+distinct/);
    return count ? `${count[1]} different border-radius sizes used` : 'Inconsistent border-radius values';
  }

  if (titleLower.includes('centralized color tokens') && item.verificationStatus !== 'Passed') {
    const count = desc.match(/(\d+)\s+unique raw hex/);
    return count ? `${count[1]} raw hex colors outside tokens` : 'Raw hex colors outside CSS tokens';
  }

  if (titleLower.includes('unused or duplicate') && item.verificationStatus !== 'Passed') {
    return 'Unused or duplicate CSS tokens';
  }

  if (desc.includes('loading and empty') || desc.includes('loading state') || desc.includes('empty state')) {
    const missing = obs.match(/missing\s+(.+?)\s+state/i);
    return missing ? `List view missing ${missing[1]} state` : 'Async list missing loading/empty states';
  }

  return cleanRuleTitle(item.ruleTitle);
}

/**
 * Single plain-English sentence explaining the problem and who it affects,
 * avoiding repetition across Found, Expected, and Why it matters.
 */
export function getFindingProblemSentence(item: FindingRecord): string {
  const desc = item.description.toLowerCase();
  const obs = item.observedResult.toLowerCase();
  const titleLower = item.ruleTitle.toLowerCase();
  const excerpt = item.evidenceExcerpt || '';
  const tag = firstTagFromExcerpt(excerpt);

  if (item.verificationStatus === 'Passed' || item.verificationStatus === 'Not applicable') {
    return item.description;
  }

  // Missing input / select / textarea label
  if (
    desc.includes('form control has no id') ||
    obs.includes('missing id / aria-label') ||
    ['input', 'select', 'textarea'].includes(tag)
  ) {
    return "Screen reader and voice-control users can't tell what this field is for without a linked label or aria-label.";
  }

  // Icon-only button
  if (desc.includes('icon-only button') || obs.includes('icon button') || desc.includes('iconbutton')) {
    return 'Screen reader users only hear "button" and can\'t tell what tapping this icon does.';
  }

  // Missing image alt
  if (
    desc.includes('<img> element is missing an alt') ||
    obs.includes('missing alt') ||
    desc.includes('contentdescription') ||
    desc.includes('accessibilitylabel')
  ) {
    return 'Screen reader users miss what this image shows because it has no alt text.';
  }

  // Clickable non-semantic div/span
  if (desc.includes('interactive child') && desc.includes('clickable <')) {
    return 'Keyboard and screen reader users get trapped when a clickable wrapper encloses another button or link.';
  }
  if (desc.includes('non-semantic <') || (desc.includes('clickable <') && obs.includes('without role'))) {
    return "Keyboard-only and screen reader users can't focus or activate this clickable element with Enter or Space.";
  }

  // Backdrop escape
  if (desc.includes('click-outside backdrop')) {
    return "Keyboard users can't dismiss this overlay using the Escape key.";
  }

  // Contrast
  if (item.category === 'Color & Contrast' && item.verificationStatus === 'Failed') {
    const ratioMatch = item.description.match(/contrast ratio of ([\d.]+:1)/i);
    const ratio = ratioMatch ? ratioMatch[1] : 'below 4.5:1';
    return `Low-vision readers and people in bright light struggle to read this text because its contrast is ${ratio} (4.5:1 needed).`;
  }

  // Small tap targets
  if (titleLower.includes('tap target') || desc.includes('44px') || obs.includes('compact tailwind size')) {
    return 'Phone users and people with limited dexterity are more likely to mistap controls smaller than 44px.';
  }

  // Input font size < 16px
  if (titleLower.includes('16px') || desc.includes('16px')) {
    return 'iPhone and iPad users get sudden automatic screen zoom when tapping form fields smaller than 16px.';
  }

  // Reduced motion
  if (titleLower.includes('prefers-reduced-motion') || desc.includes('prefers-reduced-motion')) {
    return "People sensitive to motion can't tone down animations when prefers-reduced-motion isn't handled.";
  }

  // Off-grid spacing
  if (item.category === 'Spacing') {
    const px = extractPxValue(item);
    return `Readers feel subtle layout misalignment because ${px || 'this spacing value'} steps off the 4px spacing scale.`;
  }

  // Unused font
  if (titleLower.includes('unused font') || desc.includes('does not appear in any font-family')) {
    const font = extractFontName(item);
    return `Visitors on mobile networks download the ${font ? `"${font}" ` : ''}font file even though the page never renders it.`;
  }

  // Too many fonts
  if (item.category === 'Typography' && desc.includes('distinct font families')) {
    const count = desc.match(/found (\d+) distinct/);
    return `Visitors see mixed type styles and wait on extra downloads across ${count ? count[1] : 'multiple'} font families.`;
  }

  // Border radius
  if (item.category === 'Border Radius') {
    return 'Visitors notice subtle visual inconsistency when controls mix too many different corner roundings.';
  }

  // Raw hex colors
  if (item.category === 'Color & Contrast' && obs.includes('hex')) {
    return 'Maintainers and users face color drift when raw hex colors aren\'t kept in shared theme variables.';
  }

  // Unused/duplicate CSS tokens
  if (item.category === 'Tokens') {
    return 'Maintainers can pick stale or conflicting theme colors when duplicate or unused CSS variables stay in the stylesheet.';
  }

  // Nesting
  if (desc.includes('nested <div> depth')) {
    return 'Screen readers and maintainers have to wade through deeply nested wrappers that clutter the layout.';
  }

  // Loading & empty states
  if (desc.includes('loading') && desc.includes('empty')) {
    return 'People on slow connections or empty screens see a blank area instead of a loading or empty state.';
  }

  // Responsive breakpoints
  if (item.category === 'Responsive') {
    return 'Phone and tablet users risk clipped panels or tiny text when responsive breakpoints are missing.';
  }

  // Visual verification
  if (item.checkSource === 'visual') {
    return "Static scans can't render real screens, so phone and desktop overflow still need a live browser check.";
  }

  // Motion & polish suggestions
  if (item.category === 'Motion & Polish') {
    if (desc.includes('sibling button') || desc.includes('share') || titleLower.includes('key') || titleLower.includes('state')) {
      return 'Pressing one button makes sibling buttons spin, disable, or change labels too because they share one state flag.';
    }
    if (desc.includes('transform-origin') || titleLower.includes('origin')) {
      return 'Menus and popovers feel detached when they pop in from nowhere instead of opening from the button that triggered them.';
    }
    if (titleLower.includes('press')) {
      return 'Users get no physical press feedback when tapping this primary action button.';
    }
    if (titleLower.includes('confirmation')) {
      return 'Users can miss that their copy or toggle action succeeded when the icon swaps without motion.';
    }
    return 'Users can find overlays abrupt when dialogs pop in without a quick fade transition.';
  }

  // Generic AI tells
  if (item.category === 'Generic AI Patterns') {
    return 'Visitors can spot generic template styling here if this effect wasn\'t chosen intentionally for your brand.';
  }

  // Clean fallback: first sentence only
  const firstSentence = item.description.split(/(?<=[.!?])\s+/)[0]?.trim() || item.description;
  return firstSentence;
}

export function getFindingFixText(item: FindingRecord): string {
  const corr = (item.recommendedCorrection || '').trim();
  if (!corr) return 'Update this element so it matches the standard above.';
  return corr;
}

export function getFindingKeepWorkingNote(item: FindingRecord): string {
  return (item.mustNotBreak || '').trim();
}
