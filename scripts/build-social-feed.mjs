// Writes public/data/social-feed.json: today's postable facts for the social autopilot (src/social.js).
// Runs after the model and edges are rebuilt. Reads only files the site already publishes.
import fs from 'node:fs';
import { buildSocialFeed } from '../lib/social/feed.js';

const read = (p) => JSON.parse(fs.readFileSync(new URL('../public/data/' + p, import.meta.url), 'utf8'));
const feed = buildSocialFeed({ model: read('snap-model.json'), edges: read('edges.json') });
fs.writeFileSync(new URL('../public/data/social-feed.json', import.meta.url), JSON.stringify(feed));
console.log(`Social feed: ${feed.games.length} upcoming games, ${feed.props.length} prop streaks, ${feed.recent.length} graded games`);
