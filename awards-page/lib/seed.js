'use strict';
// On first start (no pages yet) adds one generic example page, as a draft, so the builder isn't empty.
const store = require('./store');
const { defaults } = require('./page');

async function seedIfEmpty() {
  if ((await store.list()).length) return;
  const p = defaults('example-award');
  p.meta.pageTitle = 'Vote for us at the Fan Choice Awards';
  p.hero.subtitle = "We're nominated at the Fan Choice Awards. Voting is open now, and it takes about a minute.";
  p.awards = [{
    ...p.awards[0],
    name: 'Fan Choice',
    fullName: 'Fan Choice Awards',
    year: '2027',
    ballotUrl: 'https://example.com/ballot',
    deadline: '2026-12-31T23:59',
    timeZone: 'America/Los_Angeles',
    nominations: [
      { category: 'Best Category', nominee: 'Nominee name', note: 'Studio or site' },
      { category: 'Another Category', nominee: 'Nominee name', note: '' },
    ],
    steps: [
      { text: 'Click **Cast your vote** to open the official ballot.', image: null },
      { text: 'Sign in or create a free account if the ballot asks you to.', image: null },
      { text: 'Find **Best Category** and select our nominee.', image: null },
      { text: 'Submit your ballot. Thank you!', image: null },
    ],
  }];
  p.share.text = 'I voted! Show some love at the Fan Choice Awards 🗳️';
  await store.save(p, null);
  console.log('  Added an example draft page: example-award');
}

module.exports = { seedIfEmpty };
