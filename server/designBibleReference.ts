import { UNTRUSTED_DATA_SYSTEM_RULE } from '../shared/untrustedPrompt.ts';

export const OFFICIAL_DESIGN_BIBLE_TITLE = 'DesignUnicorn UI/UX Design Knowledge Reference';

export const OFFICIAL_DESIGN_BIBLE_SOURCE = 'designunicorn-official-bible.md';

export const OFFICIAL_DESIGN_BIBLE_TEXT = `# UI/UX Design Knowledge Reference

## How to read this
- **REQUIRED**: accessibility, legal or app store matters. These claims come from the source material and have not been checked against current official rules.
- **DEFAULT**: good design practice. A deliberate brand or product reason can override it.
- The user's explicit brand and requirements override any DEFAULT.

## 1. Core principles
- Show the real product and say plainly what it does.
- Give each screen one clear primary action.
- Remove anything whose absence would not change the meaning.
- Keep colours, fonts, spacing and corner radii consistent across screens.
- Use few effects and put them where they matter.

## 2. Signs of generic AI design (DEFAULT: avoid)
- **Colour and surface:** decorative gradients (especially purple, blue or rainbow), purple-and-black schemes, neon or basic pastels, unintended pure white backgrounds, radial glow orbs, dot grids, coloured accent stripes, drop shadows on everything, heavy liquid glass or blur.
- **Type and icons:** reflexive use of Inter, Geist or Space Grotesk; reflexive use of Lucide icons (fine when chosen deliberately as the only icon set); emojis in place of icons; sparkle icons; gradient text.
- **Layout:** three feature cards in a row, bento grids, cards inside cards, reflexive three-tier pricing, uncalculated soft corners, fake terminal windows, tilted fake phones.
- **Copy:** "AI-powered" headlines, "it's not X, it's Y", overused em dashes, checkmark bullet walls, fake testimonials, "Welcome back!", explanatory subheaders under obvious titles, the same button label repeated across plans.
- **Motion:** hover effects on everything, animated arrows, endless loops.
- **Missing basics:** real product demo, skeleton loaders, Terms of Service, Privacy Policy.

## 3. Foundations

### Colour
- Use a neutral or single-hue ramp, one or more accents, and semantic colours for states such as success, warning and error.
- DEFAULT: 60% main colour, 30% secondary, 10% accent.
- Reserve the accent for the main action. Semantic state colours are separate.
- REQUIRED: text contrast of at least 4.5:1.

### Type, sizing and spacing
- DEFAULT: body text and inputs at least 16px. Smaller inputs cause iPhone browsers to zoom.
- DEFAULT: tap targets at least 44pt (44px on web).
- Keep labels close to their fields, with more space between fields and the most between groups.
- Inner corner radius = outer radius minus the padding between them.
- Use one icon set with matching stroke, corners and grid.

### Accessibility (REQUIRED)
- Check contrast, labels and tap targets.
- Respect Reduce Motion.

## 4. UX laws
| Law | Apply it as |
|---|---|
| Jakob | Follow conventions people know from other apps |
| Hick | Fewer choices, faster decisions |
| Von Restorff | Make the primary action visibly distinct |
| Aesthetic-usability | Polished alignment and consistency build tolerance for small bugs |
| Peak-end | Make completion feel good |
| Zeigarnik | Show unfinished progress |
| Goal-gradient | Show how close the user is to finishing |
| Fitts | Make targets large and easy to reach |
| Proximity | Things placed close read as related |
| Common region | Things in one container read as a group |
| Miller | Group lists longer than about seven items |
| Serial position | Put the most important items first or last |
| Tesler | Let the system absorb complexity with smart defaults |
| Doherty | Respond or show progress within 400ms |

## 5. Screen patterns

### Sign-in
- Combine sign-in and sign-up, with no tabs.
- Put Apple and Google buttons first, and email as one quieter button that opens the form.
- Drop the heading, welcome text and surrounding card.
- Real artwork at the top, buttons at thumb height.
- Badge the previously used method "Last used".
- REQUIRED: Privacy and Terms links. An iPhone app offering Google sign-in also needs a privacy-preserving option, usually Sign in with Apple.

### Dashboard
- Flat colours, one icon set, no meaningless NEW, HOT or LIVE badges.
- No nested cards. Group related data.
- Animate only values that change.

### Pricing page
- Each plan lists only what it adds ("Everything in Free, plus"), with a full comparison table below.
- Price is the most prominent item on each card.
- Highlight one recommended plan.
- Monthly/yearly switch showing the real saving.
- Button labels state what happens, such as "Start 14-day trial".
- Reassurance such as "Cancel anytime" only when true.

### Mobile paywall
- Brand colours; no crowns, sparkles or gradients.
- Up to three features, one icon each.
- Yearly and monthly plans only, with one accurate savings badge.
- Show a trial timeline: access today, reminder (for example day 5), charge and amount (for example day 7). The reminder must actually be sent.
- Clearly visible close button.
- REQUIRED: no fake countdowns; billed price more prominent than the per-month equivalent; trial length and later price stated; Restore Purchases, Terms and Privacy available; no free-trial toggle.

### Landing page
- Real screenshots in a real, untilted device frame, with the product as the focus.
- Plain headline understood in one read.
- One primary action and one quiet link.
- Calm type, fitting background, no eyebrow pills or extra icons.
- Social proof only if real.

### App Store screenshots
- Brand colour background and a few outcome-focused words per slide.
- Best screens first; the first three matter most in search.
- Angled phones and one graphic flowing across slides.
- REQUIRED: mostly show the app in use. Ratings must be real and current. No prices or Apple award badges used as boasts.

## 6. Motion and interaction (DEFAULT)
- Pick about two signature details per app. Functional feedback and loading states don't count toward that limit.

| Detail | Behaviour |
|---|---|
| Rolling numbers | Digits roll on change, under 500ms |
| Reactive icons | Bounce and change state without shifting layout |
| Show where it went | Copy of saved item flies to its destination, under 1s |
| Hold to peek | Long press shows preview and actions; tap still opens |
| Card zoom | Card grows into the detail screen and shrinks back |
| Haptics | Refresh, switches and success only; never typing, scrolling or ordinary taps |
| Celebration | Confetti or similar for rare milestones only |

- **Optional transitions:** tab highlight moving front edge first; skeletons turning into content; search icon unrolling into a bar; heart filling like liquid; dark mode spreading from its switch; card lifting when dragged; stacked profiles fanning out; notifications piling up; side cards shrinking behind the centre card; deleted row folding away.
- **Optional menu effects:** frosted menu sliding over content; tab bar bending at the thumb; highlight stretching to the next tab, then snapping.
- **Isolated button feedback:** DEFAULT — Pressing one button updates loading, copied, or pressed state only on that button rather than sharing one boolean across sibling controls.
- **Origin-aware menus:** DEFAULT — Dropdown menus, selects, and popovers open and close from their trigger edge using transform-origin and side direction instead of popping in detached.

## 7. Component vocabulary
| Name | Meaning |
|---|---|
| Action sheet | Choices sliding up from the bottom |
| Context menu | Actions for a specific item |
| Picker wheel | Scrollable wheel of values |
| Slider | Drag to set a value in a range |
| Switch | On/off control |
| Accordion | Sections that expand and collapse |
| Tooltip | Small explanation attached to an element |
| Avatar stack | Overlapping profile pictures |
| Search bar | Text input for finding content |
| Modal | Overlay that takes focus until dismissed |
| Breadcrumbs | Path showing location in a hierarchy |
| Rating stars | Star-based score display or input |
| Skeleton loader | Layout-shaped placeholder while content loads |

## 8. Checks before shipping
1. **Squint:** blurred, the headline, main button and product still stand out.
2. **Five seconds:** a new viewer can say what it is and what to click.
3. **Delete:** remove anything the screen doesn't need. Keep required legal and accessibility items.
4. **Accessibility:** contrast, labels, tap targets, Reduce Motion.
5. **Truth:** ratings, savings, user counts, deadlines and reassurances are real.
`;

export function buildBibleSystemPrompt(rolePreamble: string): string {
  return `${rolePreamble}

Always evaluate and advise STRICTLY using the rules written in DesignUnicorn's official UI/UX Design Knowledge Reference below.
Important governance rules:
- Distinguish **REQUIRED** (accessibility, legal, or app store matters — note that source claims are not independently certified against current official rules) from **DEFAULT** (good practice that a deliberate brand or user requirement can override) and **OPTIONAL** (creative suggestions).
- STRICT ADHERENCE: Only flag issues that map directly to a rule explicitly written in the reference below (or in the user's assigned Design Bible). Do NOT invent, add, or assume extra rules or arbitrary numeric thresholds (such as a 4px/8px spacing grid, max raw hex counts, unused-font warnings, or unrequested motion effects) that are not written in the reference.
- The user's explicit brand and requirements always override any DEFAULT.
- Never assume one visual aesthetic is universally correct.
- Provide specific evidence from the supplied context and never invent rendered screenshot observations.

${UNTRUSTED_DATA_SYSTEM_RULE}

---
${OFFICIAL_DESIGN_BIBLE_TEXT}
---`;
}
