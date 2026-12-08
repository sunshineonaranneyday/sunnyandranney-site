import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Email, amount, escape, lead, lines, noWidow, offerClaims, offerLine, render } from './email.mjs';
import { STORE_TIERS, USUAL_PERCENT, blank, check, clean, defaults, draftSale, emailNeeds, emailToWorkOn, forKind, hoursOf, isEmailDate, isExtraDate, isSendDate, isSendDay, nextSend, previewBrief, sendDays, sendLabel, summary, termsLine, thisWeeksSend, toSale, typeset, usualEnds } from './special.mjs';
import { WORKWEEK_START_DAY } from '../time-clock/hours.mjs';
import { impactFromPage } from './impact.mjs';

const SEND = '2026-11-17';
const TERMS = { ends: '2026-11-29' };
const tiers = (rows, extra = {}) => clean({ kind: 'tiers', headline: 'The holidays are here. So are the savings.', tiers: rows, ...TERMS, ...extra });
const percent = (extra = {}) => clean({ kind: 'percent', percent: 20, ...TERMS, ...extra });
/** A special as saved before 2026-11-16, when it had its own label, button, link, fine print and "off what". */
const OLD_EXTRAS = { label: 'Our label', cta: 'Click here', link: '//evil.example/x', details: 'Old fine print.', what: 'all rugs' };

// ─── The email's building blocks ─────────────────────────────────────
test('escape covers the five characters HTML cares about', () => {
  assert.equal(escape(`Sunny & "Ranney" <'s>`), 'Sunny &amp; &quot;Ranney&quot; &lt;&#x27;s&gt;');
});

test('noWidow joins the last two words, outside tags only', () => {
  assert.equal(noWidow('Nov 14 to Dec 19'), 'Nov 14 to Dec&nbsp;19');
  assert.equal(noWidow('a <b class="x">bold</b>'), 'a&nbsp;<b class="x">bold</b>');
  assert.equal(noWidow('one'), 'one');
});

test('amounts are written in full, or short when asked', () => {
  assert.equal(amount(1000, false), '$1,000+');
  assert.equal(amount(2500, true), '$2.5k+');
  assert.equal(amount(1250, true), '$1.25k+');
  assert.equal(amount(500, true), '$500+');
  assert.equal(amount('?', true), '$?+');
});

test('a row with a $10,000+ tier writes every amount short, so the row stays even', () => {
  const html = new Email({ send_date: SEND }).tiers([[5000, 10], [10000, 15], [25000, 20]]);
  assert.match(html, /off \$5k\+/);
  assert.match(html, /off \$10k\+/);
  assert.doesNotMatch(html, /\$5,000\+/);
  assert.throws(() => new Email({ send_date: SEND }).tiers([[250, 10]]), /2 to 4 tiers/);
});

test('the list over the events says only what the dates support', () => {
  const d = (...isos) => isos.map((iso) => ({ d: new Date(`${iso}T00:00:00Z`) }));
  assert.equal(Email.leadIn(d('2026-11-21', '2026-11-28', '2026-12-05')), 'Then every Saturday:');
  assert.equal(Email.leadIn(d('2026-11-21', '2026-12-05')), 'More Saturdays:');
  assert.equal(Email.leadIn(d('2026-12-05', '2026-12-10')), 'More dates:');
  assert.equal(Email.leadIn(d('2026-12-19')), 'One more date:');
});

test('the line under the event title comes from the dates still ahead, so it never goes stale', () => {
  const d = (...isos) => isos.map((iso) => new Date(`${iso}T00:00:00Z`));
  const sat = { title: 'Kids’ Christmas Saturdays', time: '11am&#8211;2pm' };
  // The title already says "Saturdays", so the line doesn't say it again; a title that doesn't, gets it
  assert.equal(Email.span(sat, d('2026-11-21', '2026-11-28', '2026-12-19')), '11am&#8211;2pm, Nov 21 to Dec 19');
  assert.equal(Email.span({ ...sat, title: 'Holiday crafts' }, d('2026-11-21', '2026-11-28')), 'Saturdays, 11am&#8211;2pm, Nov 21 to Nov 28');
  assert.equal(Email.span(sat, d('2026-12-19')), ''); // the card already says it all
  const mixed = { title: 'December', when: 'Late shopping nights and Saturday crafts' };
  assert.equal(Email.span(mixed, d('2026-12-03', '2026-12-12')), 'Late shopping nights and Saturday crafts, Dec 3 to Dec 12');
  // A typed date would go stale the week it passed, so it stops the build
  assert.throws(() => Email.span({ ...mixed, when: 'Crafts, Nov 14 to Dec 19' }, d('2026-12-03', '2026-12-12')), /can't name dates/);
  assert.throws(() => Email.span({ ...mixed, when: 'Crafts through December 19' }, d('2026-12-03', '2026-12-12')), /can't name dates/);
  assert.doesNotThrow(() => Email.span({ ...mixed, when: 'Decorate a cookie, 11am&#8211;2pm' }, d('2026-12-03', '2026-12-12')));
  assert.throws(() => Email.span({ ...sat, when: 'Saturdays' }, d('2026-11-21', '2026-11-28')), /leave out "when"/);
  assert.throws(() => Email.span({ title: 'December' }, d('2026-12-03', '2026-12-12')), /needs a "when"/);
});

test('the calendar links start at the next date, with only the dates still ahead', () => {
  const e = {
    title: 'Kids’ Christmas Saturdays',
    time: '11am&#8211;2pm',
    calendar: { title: 'Kids at S&R', start: '11:00', end: '14:00', intro: 'Holiday crafts for kids, 11am-2pm:', ics: 'https://sunnyandranney.com/events/x.ics/' },
    items: [
      { date: '2026-11-14', what: 'Build a snowman' },
      { date: '2026-11-21', what: 'Write a letter to Santa' },
      { date: '2026-11-28', what: 'Color a Sunny &amp; Ranney banner', note: 'Plus Greg, aka Santa&nbsp;Paws' },
    ],
  };
  const html = new Email({ send_date: '2026-11-17', events: [e] }).events();
  const google = decodeURIComponent(html.match(/href="(https:\/\/calendar\.google\.com[^"]+)"/)[1].replace(/&amp;/g, '&'));
  assert.match(google, /dates=20261121T110000\/20261121T140000/);
  assert.match(google, /recur=RRULE:FREQ=WEEKLY;COUNT=2/);
  assert.match(google, /Nov 21: Write a letter to Santa\nNov 28: Color a Sunny & Ranney banner\. Plus Greg, aka Santa Paws/);
  assert.doesNotMatch(google, /Nov 14|snowman/);
  assert.match(html, /Add every date to your calendar:/);
  // One date left: one event, no repeat
  const last = new Email({ send_date: '2026-11-24', events: [e] }).events();
  assert.doesNotMatch(last, /recur=/);
  assert.match(last, /Add it to your calendar:/);
  assert.throws(() => new Email({ send_date: '2026-11-17', events: [{ ...e, calendar: { ...e.calendar, start: '11am' } }] }).events(), /HH:MM/);
});

test('past event dates drop out, and the next one is "this" or "up next"', () => {
  const e = { items: [{ date: '2026-11-14', what: 'a' }, { date: '2026-11-21', what: 'b' }, { date: '2026-12-05', what: 'c' }] };
  const [first, rest, when] = new Email({ send_date: '2026-11-17' }).upcoming(e);
  assert.equal(first.what, 'b');
  assert.deepEqual(rest.map((it) => it.what), ['c']);
  assert.equal(when, 'This Saturday &middot; Nov 21');
  assert.equal(new Email({ send_date: '2026-11-10' }).upcoming({ items: [{ date: '2026-11-30', what: 'x' }] })[2], 'Up next &middot; Nov 30');
  assert.equal(new Email({ send_date: '2026-12-21' }).upcoming(e)[0], null);
});

// ─── What Staci types ────────────────────────────────────────────────
test('clean reads numbers the way people type them and drops anything unknown', () => {
  const s = clean({ kind: 'tiers', headline: '  Big   sale ', tiers: [{ spend: '$1,000', percent: '20%' }, { spend: 'abc', percent: 2.5 }], hack: 1 });
  assert.equal('headline' in s, false, 'there’s no headline to write: the store’s words go over the deal');
  assert.deepEqual(s.tiers, [{ spend: 1000, percent: 20 }, { spend: null, percent: null }]);
  assert.equal('hack' in s, false);
  assert.equal(clean({ kind: 'nope' }).kind, '');
  // Only the deal, the last day and the sale's own rows/note are Staci's: anything an old special saved besides is dropped
  assert.deepEqual(Object.keys(clean({ kind: 'percent', percent: 20, ...TERMS, ...OLD_EXTRAS })).sort(), ['deals', 'ends', 'eyebrow', 'kind', 'name', 'note', 'percent', 'tiers', 'windows']);
});

test('a good tiered special has nothing wrong with it', () => {
  assert.deepEqual(check(tiers([{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }, { spend: 1000, percent: 20 }]), SEND), {});
});

test('tiers need round, growing amounts and growing percents, 2 to 4 of them', () => {
  const e = check(tiers([{ spend: 260, percent: 10 }, { spend: 250, percent: 10 }, { spend: null, percent: 95 }]), SEND);
  assert.match(e['tiers.0.spend'], /multiple of \$50/);
  assert.match(e['tiers.1.percent'], /bigger percent than the one above it \(10%\)/);
  assert.match(e['tiers.2.spend'], /Add how much/);
  assert.match(e['tiers.2.percent'], /from 1 to 90/);
  assert.match(check(tiers([{ spend: 500, percent: 10 }, { spend: 250, percent: 15 }]), SEND)['tiers.1.spend'], /bigger amount than the one above it \(\$500\)/);
  assert.match(check(tiers([{ spend: 250, percent: 10 }]), SEND).tiers, /at least 2/);
  const five = Array.from({ length: 5 }, (_, k) => ({ spend: 250 * (k + 1), percent: 5 * (k + 1) }));
  assert.match(check(tiers(five), SEND).tiers, /4 tiers at most/);
  assert.match(check(tiers([{ spend: 25, percent: 5 }, { spend: 60000, percent: 10 }]), SEND)['tiers.0.spend'], /from \$50 to \$50,000/);
});

test('each kind asks only for what it needs', () => {
  assert.match(check(percent({ percent: '' }), SEND).percent, /Add the percent/);
  assert.deepEqual(check(percent(), SEND), {});
  // Nothing else is asked of any kind, so nothing else can be wrong
  for (const s of [percent(OLD_EXTRAS), tiers([{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }], OLD_EXTRAS), clean({ kind: 'headline', headline: 'Hi', ...OLD_EXTRAS })]) assert.deepEqual(check(s, SEND), {});
  // A week with no sale needs nothing: no discount, no terms, nothing to write
  assert.deepEqual(check(clean({ kind: 'headline' }), SEND), {});
  assert.match(check(clean({}), SEND).kind, /Pick this week’s sale/);
});

test('the words around the deal are always the store’s, whatever an old special saved', () => {
  for (const kind of ['tiers', 'percent', 'headline']) {
    const s = clean({ kind, headline: 'Hi', tiers: [{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }], percent: 20, ...TERMS, ...OLD_EXTRAS });
    const sale = toSale(s);
    const d = defaults(kind);
    assert.deepEqual([sale.name, sale.cta, sale.url], [d.label, d.cta, d.link], kind);
    assert.ok(!JSON.stringify(sale).includes('evil') && !JSON.stringify(sale).includes('Old fine print') && !JSON.stringify(sale).includes('rugs'), kind);
    assert.ok(sale.url.startsWith('/') && !sale.url.startsWith('//'), kind);
  }
});

test('a discount can’t be saved without its last day; where it counts is never asked', () => {
  for (const s of [tiers([{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }], { ends: '' }), percent({ ends: '' })]) {
    const e = check(s, SEND);
    assert.deepEqual(Object.keys(e), ['ends']);
    assert.match(e.ends, /last day of the sale/);
  }
  // A special saved when "where" was a choice: dropped, and the fine print says showroom and online
  const old = clean({ kind: 'percent', percent: 20, what: 'everything', where: 'store', ends: '2026-11-29' });
  assert.equal('where' in old, false);
  assert.equal(termsLine(old), 'In the showroom and online. Ends Sunday, Nov 29.');
});

test('an end date has to fall after the email goes out, and not too far after', () => {
  const ends = (d) => check(percent({ ends: d }), SEND).ends;
  assert.equal(ends('2026-11-22'), undefined);
  assert.match(ends('2026-11-16'), /before the email goes out/);
  assert.match(ends('2027-02-01'), /within 60 days/);
  assert.match(ends('2026-02-30'), /isn’t a date/);
});

test('the offer gets the store’s defaults, curly quotes and safe HTML', () => {
  const sale = toSale(percent());
  assert.deepEqual(sale, { kind: 'percent', name: 'Storewide sale', cta: 'Shop the sale', url: '/shop/', percent: 20, what: 'everything.', details: 'In the showroom and online. Ends Sunday, Nov 29.' });
  // The big line is the store's for each kind, whatever an old special saved
  const h = toSale(clean({ kind: 'headline', headline: `Kids' crafts & "Santa Paws" <3` }));
  assert.equal(h.headline, 'New in the showroom this week.');
  assert.equal(toSale(tiers([{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }], { headline: 'Typed once' })).headline, 'Spend more, save more.');
  assert.equal(toSale(tiers([{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }])).name, 'This week’s sale');
  assert.equal(h.details, undefined, 'a week with no sale has no fine print');
  assert.equal(h.url, '/shop/?collection=new-arrivals');
  assert.equal(h.cta, 'See what’s new');
  assert.equal(typeset("'Tis the season"), '&#8216;Tis the season');
});

test('the subject and preheader can only promise what the offer gives', () => {
  const sale = { kind: 'tiers', tiers: [[250, 10], [500, 15], [1000, 20]] };
  // {offer} and {upto} are written from the offer, so Staci's numbers never need typing twice
  assert.deepEqual(lines({ sale, subject: 'Save Up to {upto}!', preheader: '{offer} Plus crafts.' }), {
    subject: 'Save Up to 20%!',
    preheader: 'Spend $250, save 10%. Spend $1,000, save 20%. Plus crafts.',
  });
  assert.equal(offerLine({ kind: 'percent', percent: 20, what: 'everything.' }), '20% off everything.');
  // The lines the Nov 17 stress tests carried before this check: tiers of $500/10% and $1,500/25%
  const two = { kind: 'tiers', tiers: [[500, 10], [1500, 25]] };
  const said = offerClaims('Spend $250, save 10%. Spend $1,000, save 20%. Save Up to 20%', two, 'preheader');
  assert.ok(said.includes('The preheader says 20%, but the sale gives 10%, 25%.'));
  assert.ok(said.includes('The preheader says up to 20%, but the most the sale gives is 25%.'));
  assert.ok(said.includes('The preheader says $250, but the tiers are $500, $1,500.'));
  assert.deepEqual(offerClaims('Spend $500, save 15%.', two, 'preheader'), ['The preheader says 15%, but the sale gives 10%, 25%.', 'The preheader pairs $500 with 15%, but that tier gives 10%.']);
  assert.deepEqual(offerClaims('Spend $500, save 25%.', two, 'preheader'), ['The preheader pairs $500 with 25%, but that tier gives 10%.']);
  assert.deepEqual(offerClaims('Save 10% on $500 up to 25% on $1.5k', two, 'preheader'), []);
  assert.deepEqual(offerClaims('Save 25% on $500', two, 'preheader'), ['The preheader pairs $500 with 25%, but that tier gives 10%.']);
  // A share isn't a discount, and a quiet week can't promise one
  assert.deepEqual(offerClaims('100% of our profits fund dream rooms', two, 'subject'), []);
  assert.deepEqual(offerClaims('Up to 30% off!', { kind: 'headline', headline: 'Hi' }, 'subject'), ['The subject says 30%, but this week has no discount.']);
  assert.throws(() => lines({ sale: { kind: 'headline' }, subject: 'Save {upto}', preheader: '' }), /asks for \{upto\}, but this week has no discount/);
  assert.throws(() => render({ send_date: SEND, sale, subject: 'Save 25% today', preheader: '' }, ['masthead']), /subject says 25%/);
});

test('spend more, save more counts the whole order, so its button opens the whole shop', () => {
  const t = toSale(tiers([{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }]));
  assert.equal(t.url, '/shop/');
  assert.equal(toSale(tiers([{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }], { link: '/shop/?sale=true' })).url, '/shop/', 'a link saved before is ignored');
});

test('the fine print is the terms, and only the terms', () => {
  assert.equal(termsLine(percent()), 'In the showroom and online. Ends Sunday, Nov 29.');
  assert.equal(termsLine(percent({ ends: '2026-11-22' })), 'In the showroom and online. Ends Sunday, Nov 22.');
  assert.equal(toSale(percent({ details: 'Can’t be combined with other offers.' })).details, 'In the showroom and online. Ends Sunday, Nov 29.');
  // Old headline specials saved an end date; a headline week has no terms, so it's left out
  assert.equal(termsLine(clean({ kind: 'headline', headline: 'Hi', ends: '2026-11-22' })), '');
});

test('saving keeps only the kind’s own fields', () => {
  const s = clean({ ...blank('percent'), percent: 20, headline: 'left over from tiers' });
  assert.deepEqual(Object.keys(forKind(s)).sort(), ['ends', 'kind', 'percent']);
  assert.deepEqual(Object.keys(forKind(clean({ ...blank('tiers'), headline: 'Hi', percent: 20 }))).sort(), ['ends', 'kind', 'tiers']);
  assert.deepEqual(Object.keys(forKind(clean({ ...blank('headline'), headline: 'Hi', ends: '2026-11-22' }))).sort(), ['kind']);
});

test('the preview draws an unfinished special without breaking', () => {
  const sale = draftSale(clean(blank('tiers')));
  assert.deepEqual(sale.tiers, [['?', '?'], ['?', '?']]);
  assert.equal(sale.headline, 'Spend more, save more.');
  const html = render(previewBrief(sale, SEND), ['masthead', 'hero', 'offer']);
  assert.match(html, /\?% off|>\?%</);
  assert.equal((html.match(/<h1/g) || []).length, 1);
  assert.match(render(previewBrief(draftSale(clean(blank('percent'))), SEND), ['offer']), /\?%&nbsp;off/);
});

test('summary reads each kind in one line', () => {
  assert.equal(summary(tiers([{ spend: 250, percent: 10 }, { spend: 1000, percent: 20 }])), '10% off $250+ · 20% off $1,000+');
  assert.equal(summary(percent()), '20% off everything');
  assert.equal(summary(clean({ kind: 'headline' })), 'No sale this week');
});

test('the ready-made sales come filled in: the usual 20% off, ending the week’s Sunday', () => {
  assert.equal(USUAL_PERCENT, 20, '148 of 190 orders Oct 20 – Nov 16, 2026 were 20% off at the register');
  assert.equal(usualEnds('2026-11-17'), '2026-11-22', 'a Tuesday email: its Sunday');
  assert.equal(usualEnds('2026-11-21'), '2026-11-22', 'sent on the Saturday: the next day');
  assert.equal(usualEnds('2026-11-22'), '2026-11-22', 'sent on a Sunday: that day');
  // Filled in as the cards fill them, they're ready as they are
  assert.deepEqual(check(clean({ kind: 'percent', percent: USUAL_PERCENT, ends: usualEnds('2026-11-17') }), '2026-11-17'), {});
});

test('the email goes out on Tuesdays', () => {
  assert.equal(nextSend('2026-11-11'), '2026-11-17');
  assert.equal(nextSend('2026-11-17'), '2026-11-17');
  assert.equal(nextSend('2026-11-15'), '2026-11-17');
  // This week's email stays this week's until its Saturday, so one that missed Tuesday can still go
  assert.equal(thisWeeksSend('2026-11-11'), '2026-11-10');
  assert.equal(thisWeeksSend('2026-11-14'), '2026-11-10');
  assert.equal(thisWeeksSend('2026-11-15'), '2026-11-17');
  assert.equal(isSendDate('2026-11-17'), true);
  assert.equal(isSendDate('2026-11-18'), false);
  assert.equal(isSendDate('2026-13-01'), false);
  assert.equal(sendLabel('2026-11-17'), 'Tue, Nov 17');
});

test('an email can go any day of its week, Sunday to Saturday like the store’s schedule; Tuesday is the usual one', () => {
  assert.equal(WORKWEEK_START_DAY, 0, 'the store’s week starts on Sunday (Gusto, the schedule)');
  assert.deepEqual(sendDays('2026-11-17'), ['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']);
  // Every day belongs to exactly one email, so they go out in order
  const days = [...sendDays('2026-11-10'), ...sendDays('2026-11-17'), ...sendDays('2026-11-24')];
  assert.equal(new Set(days).size, 21);
  assert.deepEqual([...days].sort(), days);
  for (const d of days) assert.ok(sendDays(thisWeeksSend(d)).includes(d), d);
  assert.equal(isSendDay('2026-11-17', '2026-11-21'), true);
  assert.equal(isSendDay('2026-11-17', '2026-11-22'), false);
  // Any other day names an extra email, which goes on that day only (isExtraDate)
  assert.equal(isSendDay('2026-11-18', '2026-11-18'), true, 'an extra email goes on its own day');
  assert.equal(isSendDay('2026-11-18', '2026-11-19'), false, 'and only then');
  assert.deepEqual(sendDays('2026-11-27'), ['2026-11-27']);
});

test('the email to work on is this week’s until it has gone out, then next week’s', () => {
  const none = () => false;
  assert.equal(emailToWorkOn('2026-11-16', none), '2026-11-17');
  assert.equal(emailToWorkOn('2026-11-19', none), '2026-11-17', 'missed its Tuesday: it can still go by Saturday');
  assert.equal(emailToWorkOn('2026-11-19', (s) => s === '2026-11-17'), '2026-11-24');
  assert.equal(emailToWorkOn('2026-11-22', none), '2026-11-24');
});

// ─── The charity's section ───────────────────────────────────────────
test('impact numbers come from the charity page, and anything unexpected stops the build', () => {
  const page = '<div><span>295+</span><span>Room Makeovers</span></div><div><b>208+</b> <i>Children Served</i></div><p>295+ Room Makeovers</p>';
  assert.deepEqual(impactFromPage(page), { rooms: '295+', children: '208+' });
  assert.throws(() => impactFromPage('<p>295+ Room Makeovers</p>'), /one "Children Served" number on the page, found none/);
  assert.throws(() => impactFromPage('<p>295+ Room Makeovers</p><p>300+ Room Makeovers</p><p>208+ Children Served</p>'), /found 295\+, 300\+/);
});

test('the charity section is one short band: the headline, the photo picked, a few lines with Read more, and its numbers', () => {
  const brief = {
    send_date: SEND,
    mission: {
      photo: { src: 'cf:x.jpg', alt: 'A family' },
      name: 'Remi &amp; Nico',
      caption: 'Remi &amp; Nico&#8217;s new accessible bathroom.',
      // The charity's summary as its site has it (Nov 17, 2026): two sentences, 209 letters
      story: 'Remi and Nico, sisters with rare genetic conditions, rely fully on their parents for daily care. Thanks to Helen and Jimmy Carlos, SOARD created a girly wheelchair-accessible bathroom fully customized to them.',
      url: 'https://sunshineonaranneyday.com/kids/x/',
      impact: { rooms: '295+', children: '208+' },
    },
  };
  const html = new Email(brief).mission();
  // One Dark Deep band (Peter, 2026-11-17: "blend in the numbers with the section ... shorten this section")
  assert.equal((html.match(/data-part="mission"/g) || []).length, 1);
  assert.doesNotMatch(html, /#FEFCF5|Every purchase builds|dream&nbsp;room/);
  // Centered like the charity's own emails: its logo, the yellow label, "See where your money goes."
  assert.match(html, /brand-logo-dark-bg-tagline-display\/trim=88;91;120;92,w=192,format=png" width="96" height="90"/);
  assert.match(html, /utm_content=charity-logo/);
  assert.match(html, />100% of our profits<\/p><h2 [^>]*text-align:center;[^>]*>See where your <em [^>]*color:#FFDA24;">money&nbsp;goes<\/em>\.<\/h2>/);
  // On the column: 536 wide on a computer (and Outlook's size), up to 560 where the style block is gone
  assert.match(html, /w=1120,h=560,[^"]*" width="536" height="268" alt="A family" style="display:block;width:100%;max-width:560px;/);
  // The caption, the first sentence only, then Read more to their page
  assert.match(html, /<strong [^>]*>Remi &amp; Nico&#8217;s new accessible bathroom\.<\/strong> Remi and Nico, sisters with rare genetic conditions, rely fully on their parents for daily&nbsp;care\.<\/p>/);
  assert.doesNotMatch(html, /Helen and Jimmy/);
  assert.match(html, /utm_content=mission-link"[^>]*padding:10px 0;[^>]*>Read more about Remi &amp; Nico&nbsp;&#8594;<\/a>/);
  assert.match(new Email({ ...brief, mission: { ...brief.mission, name: '' } }).mission(), />Read more about them&nbsp;&#8594;</);
  assert.doesNotMatch(html, /mission-button|bgcolor="#FFDA24"/, 'no yellow button in the charity section');
  // The numbers in the same band, under a muted rule, a third of the column each even on the smallest phone,
  // at 32px there while each has three digits at most
  assert.match(html, /border-top:1px solid #5A5B61;">[^]*>295\+<[^]*>208\+<[^]*>\$0</);
  assert.equal((html.match(/<div class="stat" style="display:inline-block;vertical-align:top;width:33\.333%;/g) || []).length, 3);
  assert.equal((html.match(/class="soard-stat soard-serif" style="[^"]*font-size:32px;line-height:36px;/g) || []).length, 3);
  const none = new Email({ ...brief, mission: { ...brief.mission, impact: undefined } }).mission();
  assert.doesNotMatch(none, /Room makeovers|#5A5B61/);
});

test('a family’s words are cut to their first sentences that fit, and one long sentence at a word', () => {
  // All 18 of the charity's summaries run 180–220 letters (Nov 17, 2026); these are three of them
  assert.equal(lead('Isla was diagnosed with a cancerous kidney tumor at just three years old. Now six and full of energy, SOARD built Isla a special Barbie-themed therapy room in partnership with Make-A-Wish Georgia.'), 'Isla was diagnosed with a cancerous kidney tumor at just three years old.');
  assert.equal(
    lead('Desmond received a life-changing home makeover from SOARD, with support from the Myfifident Foundation—creating a safe, imaginative bedroom and an accessible bathroom that fosters independence and comfort.'),
    'Desmond received a life-changing home makeover from SOARD, with support from the Myfifident Foundation—creating a safe, imaginative bedroom&#8230;',
  );
  // Short enough whole, it stays whole; an abbreviation isn't a sentence's end
  assert.equal(lead('Dylan has MECP2 Duplication Syndrome. SOARD is building a therapy room so he can learn and grow.'), 'Dylan has MECP2 Duplication Syndrome. SOARD is building a therapy room so he can learn and grow.');
  assert.equal(lead('Amari met Dr. Lee in 2020, after the crash, and the two have worked on his walking every week since, through two surgeries and a long recovery. He loves it.'), 'Amari met Dr. Lee in 2020, after the crash, and the two have worked on his walking every week since, through two surgeries and a long&#8230;');
  // Typeset words count as one letter each, and a cut never lands inside one
  const typeset = 'Their bathroom door was only two feet wide, too narrow to wheel the sisters through. Now they have a bathroom built around their needs, at no cost to their&nbsp;family.';
  assert.equal(lead(typeset), 'Their bathroom door was only two feet wide, too narrow to wheel the sisters through.');
  assert.ok(!/&[#\w]*$/.test(lead('x'.repeat(10) + ' &#8220;' + 'y '.repeat(80))));
});

test('the ready-made spend-more sale starts on the store’s own amounts, a sale ready to go', () => {
  // The Nov 3, 2026 email: Spend $250 → Save 10%, $500 → 15%, $1,000 → 20%
  assert.deepEqual(STORE_TIERS, [{ spend: 250, percent: 10 }, { spend: 500, percent: 15 }, { spend: 1000, percent: 20 }]);
  const sale = clean({ kind: 'tiers', tiers: STORE_TIERS.map((t) => ({ ...t })), ends: '2026-11-22' });
  assert.deepEqual(check(sale, '2026-11-17'), {});
});

// ─── A sale by the hour (Black Friday, Nov 27, 2026) ─────────────────
const BLACK_FRIDAY = {
  kind: 'times',
  name: 'Black Friday weekend',
  windows: [
    { day: '2026-11-27', from: '10:00', to: '13:00', percent: '30' },
    { day: '2026-11-27', from: '13:00', to: '17:00', percent: '25%' },
    { day: '2026-11-28', from: '', to: '', percent: 25 },
  ],
};

test('a sale by the hour reads its rows, ends on its last day, and goes out in the tiers’ row', () => {
  const s = clean(BLACK_FRIDAY);
  assert.equal(s.ends, '2026-11-28', 'it ends on its last row’s day: there’s no end date to type');
  assert.deepEqual(s.windows[1], { day: '2026-11-27', from: '13:00', to: '17:00', percent: 25 });
  assert.deepEqual(check(s, '2026-11-26'), {}, 'an email the day before can carry it');
  assert.deepEqual(forKind(s), { kind: 'times', name: 'Black Friday weekend', windows: s.windows, ends: '2026-11-28' });
  assert.equal(summary(s), '30% Fri 10am–1pm · 25% Fri 1–5pm · 25% Sat all day');
  const sale = toSale(s);
  assert.deepEqual(sale.windows, [[30, 'Fri', '10am&#8211;1pm'], [25, 'Fri', '1&#8211;5pm'], [25, 'Sat', 'all day']]);
  assert.equal(sale.headline, 'Black Friday weekend');
  assert.equal(sale.details, 'In the showroom and online. Ends Saturday, Nov 28.');
  // What the subject line can say: {offer} and {upto} from its best percent, and only percents it gives
  assert.equal(offerLine(sale), 'Up to 30% off Friday and Saturday.');
  assert.equal(lines({ subject: 'Black Friday: {upto} off until 1pm', preheader: '{offer}', sale }).subject, 'Black Friday: 30% off until 1pm');
  assert.deepEqual(offerClaims('25% off all day Saturday', sale, 'subject'), []);
  assert.deepEqual(offerClaims('40% off', sale, 'subject'), ['The subject says 40%, but the sale gives 30%, 25%.']);
  assert.deepEqual(offerClaims('Up to 25% off', sale, 'subject'), ['The subject says up to 25%, but the most the sale gives is 30%.']);
  const html = render({ ...previewBrief(sale, '2026-11-26'), subject: 'Black Friday' }, ['masthead', 'hero', 'offer', 'footer']);
  for (const bit of ['Black Friday&nbsp;weekend', '>30%<', 'off&nbsp;Fri<br>10am&#8211;1pm', 'off&nbsp;Sat<br>all day', 'Ends Saturday, Nov&nbsp;28.']) {
    assert.ok(html.includes(bit), bit);
  }
});

test('a sale by the hour says what’s wrong row by row, in words Staci can act on', () => {
  const s = (o) => clean({ ...BLACK_FRIDAY, ...o });
  assert.match(check(s({ name: '' }), '2026-11-26').name, /Name the sale/);
  assert.match(check(s({ name: 'x'.repeat(41) }), '2026-11-26').name, /keep it to 40/);
  assert.match(check(s({ windows: BLACK_FRIDAY.windows.slice(0, 1) }), '2026-11-26').windows, /at least 2/);
  assert.match(check(s({}), '2026-11-28')['windows.0.day'], /before the email goes out/);
  const rows = (...w) => check(s({ windows: w }), '2026-11-26');
  const fri = (from, to, percent = 30) => ({ day: '2026-11-27', from, to, percent });
  assert.match(rows(fri('13:00', '10:00'), fri('13:00', '17:00'))['windows.0.hours'], /end after it starts/);
  assert.match(rows(fri('10:00', ''), fri('13:00', '17:00'))['windows.0.hours'], /when it ends/);
  assert.match(rows(fri('10:00', '13:00'), fri('12:00', '17:00'))['windows.1.hours'], /starts before the one above it ends \(1pm\)/);
  assert.match(rows(fri('', ''), fri('13:00', '17:00'))['windows.1.day'], /runs all day/);
  assert.match(rows(fri('10:00', '13:00'), fri('', ''))['windows.1.hours'], /give this one its hours/);
  assert.match(rows({ day: '2026-11-28', from: '', to: '', percent: 25 }, fri('10:00', '13:00'))['windows.1.day'], /in order/);
  assert.match(rows(fri('10:00', '13:00', 95), fri('13:00', '17:00', null))['windows.0.percent'], /from 1 to 90/);
  // Four across, a small phone has room for whole hours only (verify.mjs, edge-by-the-hour-4)
  const sat = (from, to) => ({ day: '2026-11-28', from, to, percent: 25 });
  assert.deepEqual(rows(fri('10:00', '12:00'), fri('12:00', '17:00'), sat('10:00', '13:00'), sat('13:00', '17:00')), {});
  assert.match(rows(fri('10:00', '12:30'), fri('12:30', '17:00'), sat('10:00', '13:00'), sat('13:00', '17:00'))['windows.0.hours'], /whole hours/);
  assert.deepEqual(rows(fri('10:00', '12:30'), fri('12:30', '17:00'), sat('10:00', '13:00')), {}, 'three across have room');
  assert.match(rows(fri('10:00', '13:00'), fri('13:00', '17:00', null))['windows.1.percent'], /Add the percent/);
  // While it's typed, the preview fills what's missing instead of breaking
  assert.deepEqual(draftSale(clean({ kind: 'times', windows: [{ day: '2026-11-27', from: '10:00', to: '13:00', percent: '' }] })).windows, [['?', 'Fri', '10am&#8211;1pm'], ['?', '?', 'all day']]);
});

test('hours read the way the store says them', () => {
  assert.equal(hoursOf('10:00', '13:00'), '10am–1pm');
  assert.equal(hoursOf('13:00', '17:00'), '1–5pm');
  assert.equal(hoursOf('09:30', '11:00'), '9:30–11am');
  assert.equal(hoursOf('11:00', '12:00'), '11am–12pm');
  assert.equal(hoursOf('', ''), 'all day');
});

// ─── More than one email a week ──────────────────────────────────────
test('an extra email has any day but a Tuesday, which is the weekly email’s', () => {
  assert.equal(isExtraDate('2026-11-27'), true);
  assert.equal(isExtraDate('2026-12-01'), false, 'a Tuesday is the weekly email’s');
  assert.equal(isExtraDate('2026-02-30'), false);
  assert.equal(isEmailDate('2026-12-01'), true);
  assert.equal(isEmailDate('2026-11-27'), true);
  assert.equal(isEmailDate('soon'), false);
});

test('a section turned off isn’t something the email still needs', () => {
  assert.deepEqual(emailNeeds(null), ['the sale', 'the products']);
  assert.deepEqual(emailNeeds({ parts: { off: ['sale'] } }), ['the products']);
  // A row straight from the database keeps its parts as JSON
  assert.deepEqual(emailNeeds({ parts: JSON.stringify({ off: ['sale', 'products'] }) }), []);
  assert.deepEqual(emailNeeds({ parts: '{not json' }), ['the sale', 'the products']);
});

// ─── A list of deals (The Holiday Furniture Event, Dec 8, 2026) ──────
const HOLIDAY_FURNITURE = {
  kind: 'deals',
  eyebrow: 'The Holiday Furniture Event',
  name: 'Big pieces. Bigger savings.',
  deals: [
    { what: 'Buy 2 accent chairs', deal: '$100 OFF' },
    { what: 'Any sofa', deal: '$150 OFF' },
    { what: 'Any sectional', deal: '$250 OFF' },
    { what: 'Any console', deal: '$150 OFF' },
    { what: 'Any dining table', deal: '$150 OFF' },
  ],
  note: 'Plus, a special spotlight on BEST Home Furnishings Custom Upholstery: 700+ fabrics to choose from!',
  ends: '2026-12-13',
};

test('a list of deals reads its rows, renders cleanly on the gold band, and supports {offer} and {upto}', () => {
  const s = clean(HOLIDAY_FURNITURE);
  assert.deepEqual(check(s, '2026-12-08'), {});
  assert.deepEqual(forKind(s), HOLIDAY_FURNITURE);
  assert.equal(summary(s), 'Buy 2 accent chairs: $100 OFF · Any sofa: $150 OFF · Any sectional: $250 OFF · Any console: $150 OFF · Any dining table: $150 OFF');
  const sale = toSale(s);
  assert.equal(sale.name, 'The Holiday Furniture Event');
  assert.equal(sale.headline, 'Big pieces. Bigger savings.');
  assert.equal(sale.deals.length, 5);
  assert.deepEqual(sale.deals[2], ['Any sectional', '$250 OFF']);
  assert.equal(sale.note, HOLIDAY_FURNITURE.note);
  assert.equal(sale.details, 'In the showroom and online. Ends Sunday, Dec 13.');
  // {upto} picks the largest dollar amount; {offer} joins the rows
  assert.equal(lines({ subject: 'Save up to {upto} on big pieces!', preheader: '{offer}', sale }).subject, 'Save up to $250 on big pieces!');
  assert.match(offerLine(sale), /Buy 2 accent chairs: \$100 OFF · Any sofa: \$150 OFF/);
  assert.deepEqual(offerClaims('Save up to $250 on sofas and sectionals', sale, 'subject'), []);
  assert.deepEqual(offerClaims('20% off everything', sale, 'subject'), ['The subject says 20%, but this sale doesn’t give a percent off.']);
  // Percent deals work with {upto} and offerClaims too
  const pctDeals = toSale(clean({ kind: 'deals', name: 'Room deals', deals: [{ what: 'All rugs', deal: '20% OFF' }, { what: 'All lamps', deal: '30% OFF' }], ends: '2026-12-13' }));
  assert.equal(pctDeals.name, 'This week’s sale', 'blank small label uses the store’s default');
  assert.equal(lines({ subject: 'Up to {upto} off', preheader: '{offer}', sale: pctDeals }).subject, 'Up to 30% off');
  assert.deepEqual(offerClaims('20% off rugs', pctDeals, 'subject'), []);
  assert.deepEqual(offerClaims('40% off rugs', pctDeals, 'subject'), ['The subject says 40%, but the sale gives 20%, 30%.']);
  // Email HTML renders the event label, headline, rows, spotlight note and fine print
  const html = render({ ...previewBrief(sale, '2026-12-08'), subject: 'The Holiday Furniture Event' }, ['masthead', 'hero', 'offer', 'footer']);
  for (const bit of ['The Holiday Furniture Event', 'Big pieces. Bigger&nbsp;savings.', 'class="deals"', 'Any&nbsp;sectional', '$250&nbsp;OFF', '700+ fabrics to choose&nbsp;from!', 'Ends Sunday, Dec&nbsp;13.']) {
    assert.ok(html.includes(bit), bit);
  }
});

test('a list of deals checks its headline, rows, lengths and end date', () => {
  const s = (o) => clean({ ...HOLIDAY_FURNITURE, ...o });
  assert.match(check(s({ name: '' }), '2026-12-08').name, /Add a headline/);
  assert.match(check(s({ name: 'x'.repeat(41) }), '2026-12-08').name, /keep it to 40/);
  assert.match(check(s({ eyebrow: 'x'.repeat(41) }), '2026-12-08').eyebrow, /keep it to 40/);
  assert.match(check(s({ note: 'x'.repeat(181) }), '2026-12-08').note, /keep it to 180/);
  assert.match(check(s({ deals: [] }), '2026-12-08').deals, /at least one deal row/);
  const eleven = Array.from({ length: 11 }, (_, k) => ({ what: `Item ${k + 1}`, deal: '$50 OFF' }));
  assert.match(check(s({ deals: eleven }), '2026-12-08').deals, /10 deal rows at most/);
  const e = check(s({ deals: [{ what: '', deal: '' }, { what: 'x'.repeat(49), deal: 'y'.repeat(25) }] }), '2026-12-08');
  assert.match(e['deals.0.what'], /Add what’s on sale/);
  assert.match(e['deals.0.deal'], /Add the savings/);
  assert.match(e['deals.1.what'], /Keep it to 48/);
  assert.match(e['deals.1.deal'], /Keep it to 24/);
  assert.match(check(s({ ends: '' }), '2026-12-08').ends, /last day of the sale/);
  // Unfinished draft renders safely in the preview
  assert.deepEqual(draftSale(clean({ kind: 'deals', deals: [] })).deals, [['Item or category', '$? OFF']]);
});
