// Runs in GitHub Actions. No npm packages needed (uses Node's built-in fetch).
// Reads the year's message history, stores only counts (no message text), writes web/out/*.json
import fs from 'node:fs';

const YEAR = 2026;
const TZ = 8; // hours ahead of UTC (Philippines = 8)
const SERVER_NAME = 'Meow Hikers'; // change to your server's name

const API = 'https://discord.com/api/v10';
const H = { Authorization: `Bot ${process.env.DISCORD_TOKEN}` };
const GUILD = process.env.GUILD_ID;
const EPOCH = 1420070400000;
const shift = TZ * 36e5;
const start = Date.UTC(YEAR, 0, 1) - shift;
const end = Date.UTC(YEAR + 1, 0, 1) - shift;
const STOP = new Set('this that with have from they what your just like about would there their been were will when them then than also dont cant its you the and for are but not all can had her was one our out get has how'.split(' '));
const U = new Map();
const bump = (o, k, n = 1) => (o[k] = (o[k] || 0) + n);
const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);
let textSeen = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(path) {
  for (;;) {
    const r = await fetch(API + path, { headers: H });
    if (r.status === 429) { await sleep(((await r.json()).retry_after + 0.2) * 1000); continue; }
    if (!r.ok) throw new Error(`${r.status} ${path}`);
    return r.json();
  }
}

function tally(m, chName) {
  const a = m.author;
  const u = U.get(a.id) ?? {
    id: a.id, username: a.username, avatar: a.avatar, name: a.global_name ?? a.username,
    messages: 0, replies: 0, attachments: 0, reactions: 0,
    ch: {}, hours: Array(24).fill(0), days: {}, emo: {}, words: {},
  };
  U.set(a.id, u);
  const d = new Date(Date.parse(m.timestamp) + shift);
  u.messages++;
  if (m.content) textSeen++;
  u.hours[d.getUTCHours()]++;
  bump(u.days, d.toISOString().slice(0, 10));
  bump(u.ch, chName);
  if (m.message_reference) u.replies++;
  u.attachments += m.attachments?.length ?? 0;
  for (const r of m.reactions ?? []) u.reactions += r.count;
  for (const e of m.content.matchAll(/<a?:(\w+):\d+>|\p{Extended_Pictographic}/gu)) bump(u.emo, e[1] ? `:${e[1]}:` : e[0]);
  const plain = m.content.replace(/<[^>]+>|https?:\/\/\S+/g, '').toLowerCase();
  for (const w of plain.match(/[a-z']{4,}/g) ?? []) if (!STOP.has(w)) bump(u.words, w);
}

function finish() {
  const all = [...U.values()].sort((a, b) => b.messages - a.messages);
  const dir = new URL('../web/out/', import.meta.url);
  fs.mkdirSync(dir, { recursive: true });
  const index = {};
  all.forEach((u, i) => {
    const days = Object.keys(u.days).sort();
    let run = 1, streak = 1;
    for (let k = 1; k < days.length; k++) {
      run = Date.parse(days[k]) - Date.parse(days[k - 1]) === 864e5 ? run + 1 : 1;
      streak = Math.max(streak, run);
    }
    const out = {
      server: SERVER_NAME, year: YEAR, name: u.name,
      messages: u.messages, rank: i + 1, total: all.length,
      percentile: Math.round(((all.length - 1 - i) / all.length) * 100),
      channels: top(u.ch, 3),
      peakHour: u.hours.indexOf(Math.max(...u.hours)),
      bestDay: top(u.days, 1)[0], streak,
      emoji: top(u.emo, 1)[0]?.[0] ?? null,
      words: top(u.words, 3).map(w => w[0]),
      avatar: u.avatar
        ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${u.avatar.startsWith('a_') ? 'gif' : 'png'}?size=256`
        : `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(u.id) >> 22n) % 6}.png`,
      replies: u.replies, reactions: u.reactions, attachments: u.attachments,
    };
    fs.writeFileSync(new URL(`${u.id}.json`, dir), JSON.stringify(out));
    index[u.username.toLowerCase()] = u.id;
  });
  fs.writeFileSync(new URL('index.json', dir), JSON.stringify(index));
  console.log(`Wrote ${all.length} members to web/out/`);
}

const snowTs = id => Number(BigInt(id) >> 22n) + EPOCH;
const textChannels = (await api(`/guilds/${GUILD}/channels`)).filter(c => c.type === 0 || c.type === 5);
// Skip channels whose newest message is older than the year (or that are empty)
const channels = textChannels.filter(c => c.last_message_id && snowTs(c.last_message_id) >= start);
console.log(`${channels.length} of ${textChannels.length} channels have ${YEAR} activity`);

let finished = 0, grand = 0;
async function scan(ch) {
  let before = String(BigInt(end - EPOCH) << 22n), done = false, n = 0, logged = 0;
  try {
    while (!done) {
      const batch = await api(`/channels/${ch.id}/messages?limit=100&before=${before}`);
      if (!batch.length) break;
      for (const m of batch) {
        before = m.id;
        if (Date.parse(m.timestamp) < start) { done = true; break; }
        if (!m.author.bot) { tally(m, ch.name); n++; grand++; }
      }
      if (Math.floor(n / 1000) > logged) { logged = Math.floor(n / 1000); console.log(`  #${ch.name}: ${n} messages so far`); }
    }
    console.log(`[${++finished}/${channels.length}] #${ch.name}: ${n} messages (total ${grand})`);
  } catch (e) {
    console.warn(`[${++finished}/${channels.length}] skipped #${ch.name}: ${e.message}`);
  }
}

// Scan 4 channels at a time
const queue = [...channels];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await scan(queue.shift()); }));
finish();
if (grand > 0 && textSeen === 0) console.warn('WARNING: no message text was received. Turn on Message Content Intent in the Discord Developer Portal (Bot tab) and run again.');
