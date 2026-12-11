// Daily: move verified warehouse archive objects from Supabase Storage to GitHub Release assets.
// Runs in GitHub Actions (.github/workflows/intel-archive.yml). Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
// GITHUB_TOKEN (contents: write) and GITHUB_REPOSITORY. See scripts/intel/github-archive.mjs for the guarantees.
import { runArchiveToGithub, selftest } from './intel/github-archive.mjs';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !GITHUB_TOKEN || !GITHUB_REPOSITORY) {
  console.error('Missing SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GITHUB_TOKEN or GITHUB_REPOSITORY.');
  process.exit(1);
}
const opts = { supabaseUrl: SUPABASE_URL, serviceKey: SUPABASE_SERVICE_ROLE_KEY, githubToken: GITHUB_TOKEN, repo: GITHUB_REPOSITORY };
if (process.argv.includes('--selftest')) {
  await selftest(opts, { log: (...a) => console.log(...a) });
  process.exit(0);
}
const stats = await runArchiveToGithub(opts,
  { maxObjects: Number(process.env.INTEL_MAX_OBJECTS || 400), log: (...a) => console.log(...a) },
);
console.log('done', JSON.stringify(stats));
