'use strict';
// Ready-made starting points for "+ New page". Each one is a complete page (design, colors, fonts,
// sample text and awards) that the user then edits. Only the text and settings are sample content:
// no images, so every template works without uploads.
const { defaults, defaultAward, defaultBadge } = require('./page');

// A deadline a few weeks out (local time in the award's time zone), so the countdown shows right away.
function deadlineIn(days) {
  const d = new Date(Date.now() + days * 864e5);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T23:59`;
}
const YEAR = String(new Date().getFullYear() + 1);

const STEPS = [
  { text: 'Click **Cast your vote** to open the official ballot.' },
  { text: 'Sign in or create a free account if the ballot asks you to.' },
  { text: 'Find **our category** and select **our nominee**.' },
  { text: 'Submit your ballot. Thank you!' },
];

function award(over) {
  return {
    ...defaultAward(),
    year: YEAR,
    deadline: deadlineIn(21),
    steps: STEPS.map((s) => ({ ...s, images: [] })),
    ...over,
  };
}

function badge(over) {
  return { ...defaultBadge(), id: Math.random().toString(36).slice(2, 10), year: YEAR, ...over };
}

const TEMPLATES = [
  {
    id: 'classic-gold',
    name: 'Classic Gold',
    description: 'Dark and gold, the look of a trophy. Bold headline on the left, award logo on the right.',
    build(slug) {
      const p = defaults(slug);
      p.meta.pageTitle = 'Vote for us at the Fan Choice Awards';
      p.hero = { eyebrow: `Awards season ${YEAR}`, title: 'Cast your vote', subtitle: "We're nominated at the Fan Choice Awards. Fan voting is open now, and it takes about a minute." };
      p.theme = { accent: '#D9B25F', accentInk: '#1A1408', background: '#121014', surface: '#1C1920', text: '#F3EFF5', muted: '#A39DAA' };
      p.design = { ...p.design, headingFont: 'Anton', bodyFont: 'Nunito Sans', headingCase: 'upper', headingSize: 'm', align: 'left', heroLayout: 'right', width: 'normal', spacing: 'normal' };
      p.awards = [award({ id: 'a1', name: 'Fan Choice', fullName: 'Fan Choice Awards', color: '#D9B25F', ink: '#1A1408',
        nominations: [
          { id: 'n1', category: 'Best New Site', nominee: 'Our site', note: '' },
          { id: 'n2', category: 'Performer of the Year', nominee: 'Performer name', note: '' },
          { id: 'n3', category: 'Best Scene', nominee: 'Scene title', note: '' },
        ] })];
      p.share.text = `I voted at the Fan Choice Awards ${YEAR}! 🏆`;
      return p;
    },
  },
  {
    id: 'red-carpet',
    name: 'Red Carpet',
    description: 'Black and red, centered and dramatic. Big condensed headline with the award logo on top.',
    build(slug) {
      const p = defaults(slug);
      p.meta.pageTitle = 'We’re nominated! Vote for us';
      p.hero = { eyebrow: `Nominated · ${YEAR}`, title: 'Walk the red carpet with us', subtitle: 'We’re up for some of the biggest awards of the year. Your vote takes a minute and means the world.' };
      p.theme = { accent: '#E50914', accentInk: '#FFFFFF', background: '#0A0A0B', surface: '#161618', text: '#F5F5F5', muted: '#A3A3A8' };
      p.design = { ...p.design, headingFont: 'Bebas Neue', bodyFont: 'Montserrat', headingCase: 'upper', headingSize: 'l', align: 'center', stepsAlign: 'center', footerAlign: 'center', heroLayout: 'center', width: 'normal', spacing: 'roomy', badgePlacement: 'top' };
      p.awards = [award({ id: 'a1', name: 'Industry', fullName: 'Industry Awards', color: '#E50914', ink: '#FFFFFF',
        nominations: [
          { id: 'n1', category: 'Studio of the Year', nominee: 'Our studio', note: '' },
          { id: 'n2', category: 'Best Feature', nominee: 'Feature title', note: '' },
        ] })];
      p.badges = [badge({ name: 'Nominee', show: true, title: 'Industry', line1: 'AWARDS', line2: 'NOMINEE', text: 'STUDIO OF\nTHE YEAR',
        finish: 'silver', wreathStyle: 'slim', medalShape: 'circle', medalFill: 'color', medalBg: '#161618', medalTextColor: '#FFFFFF', textStyle: 'color', textColor: '#FFFFFF', font: 'Bebas Neue' })];
      p.share.text = 'I just voted for them on the red carpet ❤️';
      return p;
    },
  },
  {
    id: 'neon-night',
    name: 'Neon Night',
    description: 'Deep purple with hot pink, modern type in normal case. Feels like a night out.',
    build(slug) {
      const p = defaults(slug);
      p.meta.pageTitle = 'Vote for us tonight';
      p.hero = { eyebrow: 'Fan voting is live', title: 'Light us up with your vote', subtitle: 'We made the shortlist. Voting is quick, free and closes soon.' };
      p.theme = { accent: '#FF3EA5', accentInk: '#14041F', background: '#0E0A1C', surface: '#19132E', text: '#F4EEFF', muted: '#A99BC8' };
      p.design = { ...p.design, headingFont: 'Space Grotesk', bodyFont: 'Inter', headingCase: 'normal', headingSize: 'l', align: 'left', heroLayout: 'right', width: 'normal', spacing: 'normal' };
      p.awards = [award({ id: 'a1', name: 'Online', fullName: 'Online Creator Awards', color: '#FF3EA5', ink: '#14041F',
        nominations: [
          { id: 'n1', category: 'Creator of the Year', nominee: 'Creator name', note: '' },
          { id: 'n2', category: 'Best Collab', nominee: 'Collab title', note: '' },
          { id: 'n3', category: 'Fan Favorite', nominee: 'Our channel', note: '' },
        ] })];
      p.share.text = 'Voted! Go light them up 💖';
      return p;
    },
  },
  {
    id: 'clean-light',
    name: 'Clean Light',
    description: 'Light background, elegant serif headings, narrow and centered. Calm and easy to read.',
    build(slug) {
      const p = defaults(slug);
      p.meta.pageTitle = 'Support our nomination';
      p.hero = { eyebrow: `${YEAR} nominations`, title: 'Thank you for supporting us', subtitle: 'We’re honored to be nominated. If you enjoy our work, a quick vote on the official ballot helps a lot.' };
      p.theme = { accent: '#A8742A', accentInk: '#FFFFFF', background: '#F7F4EF', surface: '#FFFFFF', text: '#1D1A17', muted: '#6B645C' };
      p.design = { ...p.design, headingFont: 'Playfair Display', bodyFont: 'Lato', headingCase: 'normal', headingSize: 'm', align: 'center', stepsAlign: 'center', footerAlign: 'center', heroLayout: 'center', width: 'narrow', spacing: 'normal' };
      p.awards = [award({ id: 'a1', name: 'Excellence', fullName: 'Excellence Awards', color: '#A8742A', ink: '#FFFFFF',
        nominations: [
          { id: 'n1', category: 'Best Direction', nominee: 'Director name', note: '' },
          { id: 'n2', category: 'Best Screenplay', nominee: 'Title', note: '' },
        ] })];
      p.share.text = 'I voted! Wishing them luck at the Excellence Awards ✨';
      return p;
    },
  },
  {
    id: 'awards-season',
    name: 'Awards Season',
    description: 'Three award shows on one page, each with its own color. Visitors pick a show with its button.',
    build(slug) {
      const p = defaults(slug);
      p.meta.pageTitle = 'Vote for us this awards season';
      p.hero = { eyebrow: `Awards season ${YEAR}`, title: 'Three shows. One favor.', subtitle: 'We’re nominated at three award shows this season. Pick a show to see our nominations and how to vote.' };
      p.theme = { accent: '#4DA3FF', accentInk: '#06121F', background: '#0C111C', surface: '#151C2B', text: '#EEF3FB', muted: '#94A3BA' };
      p.design = { ...p.design, headingFont: 'Barlow Condensed', bodyFont: 'DM Sans', headingCase: 'upper', headingSize: 'l', align: 'left', heroLayout: 'right', width: 'wide', spacing: 'normal', multi: 'tabs' };
      p.awards = [
        award({ id: 'a1', name: 'Fan Choice', fullName: 'Fan Choice Awards', color: '#4DA3FF', ink: '#06121F', deadline: deadlineIn(14),
          nominations: [{ id: 'n1', category: 'Fan Favorite', nominee: 'Our site', note: '' }, { id: 'n2', category: 'Best Scene', nominee: 'Scene title', note: '' }] }),
        award({ id: 'a2', name: 'Industry', fullName: 'Industry Awards', color: '#FFB547', ink: '#1F1404', deadline: deadlineIn(21),
          nominations: [{ id: 'n1', category: 'Studio of the Year', nominee: 'Our studio', note: '' }] }),
        award({ id: 'a3', name: 'Online', fullName: 'Online Awards', color: '#6BD49A', ink: '#04170C', deadline: deadlineIn(28),
          nominations: [{ id: 'n1', category: 'Best Newcomer', nominee: 'Performer name', note: '' }, { id: 'n2', category: 'Best Series', nominee: 'Series title', note: '' }] }),
      ];
      p.share.text = 'I voted at all three! 🏆🏆🏆';
      return p;
    },
  },
  {
    id: 'winners-showcase',
    name: 'Winners Showcase',
    description: 'Puts our wins front and center: Winning scenes and Our awards are on, the steps are off.',
    build(slug) {
      const p = defaults(slug);
      p.meta.pageTitle = 'Our award-winning year';
      p.hero = { eyebrow: 'Award-winning', title: 'Help us win again', subtitle: 'Fans like you helped us take home our past awards. We’re nominated again this year.' };
      p.theme = { accent: '#E8B04B', accentInk: '#1C1204', background: '#120E0A', surface: '#1D1712', text: '#F6EFE6', muted: '#B3A595' };
      p.design = { ...p.design, headingFont: 'DM Serif Display', bodyFont: 'Work Sans', headingCase: 'normal', headingSize: 'l', align: 'left', heroLayout: 'left', width: 'normal', spacing: 'normal', badgePlacement: 'award' };
      p.awards = [award({ id: 'a1', name: 'Fan Choice', fullName: 'Fan Choice Awards', color: '#E8B04B', ink: '#1C1204', showSteps: false,
        nominations: [
          { id: 'n1', category: 'Best Scene', nominee: 'Scene title', note: '' },
          { id: 'n2', category: 'Best New Site', nominee: 'Our site', note: '' },
        ] })];
      p.badges = [badge({ name: 'Nominee', show: true, title: 'Fan Choice', text: 'BEST SCENE', targets: ['a1:n1'] })];
      p.historyDisplay = { ...p.historyDisplay, show: true, showWinners: true, title: 'Our awards', winnersTitle: 'Our winning scenes' };
      p.share.text = 'Voted! Let’s help them win again 🏆';
      return p;
    },
  },
  {
    id: 'last-call',
    name: 'Last Call',
    description: 'Short and urgent for the final days: black and yellow, compact, no steps, straight to the ballot.',
    build(slug) {
      const p = defaults(slug);
      p.meta.pageTitle = 'Last chance to vote for us';
      p.hero = { eyebrow: 'Voting closes soon', title: 'Last call to vote', subtitle: 'Only a few days left. One minute, one click, and you’ve made a difference.' };
      p.theme = { accent: '#FFD400', accentInk: '#121212', background: '#111111', surface: '#1B1B1B', text: '#FAFAFA', muted: '#A6A6A6' };
      p.design = { ...p.design, headingFont: 'Archivo Black', bodyFont: 'Inter', headingCase: 'upper', headingSize: 'm', align: 'left', heroLayout: 'none', width: 'narrow', spacing: 'compact' };
      p.awards = [award({ id: 'a1', name: 'Fan Choice', fullName: 'Fan Choice Awards', color: '#FFD400', ink: '#121212', deadline: deadlineIn(3), showSteps: false,
        nominations: [{ id: 'n1', category: 'Best Category', nominee: 'Our nominee', note: '' }] })];
      p.share.text = 'Last call! I voted, you should too ⏰';
      return p;
    },
  },
];

const list = () => TEMPLATES.map(({ id, name, description }) => ({ id, name, description }));
const build = (id, slug) => TEMPLATES.find((t) => t.id === id)?.build(slug) || null;

module.exports = { list, build };
