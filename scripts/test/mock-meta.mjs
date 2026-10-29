// Simulated Meta Graph API for testing fetch-meta.mjs without a token. Load it with
//   META_ACCESS_TOKEN=x META_AD_ACCOUNT_ID=1 node --import ./scripts/test/mock-meta.mjs scripts/fetch-meta.mjs
// (run from a scratch folder so data/ isn't written into the project).
//
// It reproduces this account's real quirks:
//   - a synchronous request split by day (time_increment=1) returns 0 spend/impressions/clicks
//   - single-day and period-total requests are correct
//   - async report read-backs only return the fields asked for (dates included)
// Switches (env):
//   ASYNC_BROKEN=1   async jobs return zero spend         JOB_FAIL=<level>  jobs at that level end "Job Failed"
//   OLD_READBACK=1   read-backs drop dates even if asked   BAD_PERDAY=1      single-day requests return zero spend
//   ADSETS_FAIL=1    the ad set list errors

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const env = process.env;
const jobs = {};
let n = 0;
const calls = { get: 0, post: 0 };
const addDays = (d, k) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };

function rows(q, zero, readback = false) {
  const t = JSON.parse(q.time_range);
  const daily = q.time_increment === '1';
  const spans = [];
  if (daily) for (let d = t.since; d <= t.until; d = addDays(d, 1)) spans.push([d, d]);
  else spans.push([t.since, t.until]);
  const keep = (q.fields || '').split(',');
  const dims = ['age', 'gender', 'publisher_platform'];
  return spans.map(([a, b]) => {
    const k = daily ? 1 : (Date.parse(b) - Date.parse(a)) / 864e5 + 1;
    const base = {
      date_start: a, date_stop: b, campaign_id: 'c1', campaign_name: 'Camp 1', objective: 'OUTCOME_ENGAGEMENT',
      spend: zero ? '0' : String(100 * k), impressions: zero ? '0' : String(5000 * k), clicks: zero ? '0' : String(90 * k),
      inline_link_clicks: String(60 * k), adset_id: 's1',
      video_thruplay_watched_actions: [{ action_type: 'video_view', value: String(40 * k) }],
      actions: [{ action_type: 'lead', value: String(5 * k) }],
    };
    const r = q.level === 'ad' ? { ...base, ad_id: 'a1', ad_name: 'Ad 1', adset_name: 'Set 1' }
      : q.breakdowns === 'age,gender' ? { ...base, age: '25-34', gender: 'male' }
        : q.breakdowns ? { ...base, publisher_platform: 'facebook' } : base;
    const isDate = (f) => f === 'date_start' || f === 'date_stop';
    const dateOk = (f) => !readback || (keep.includes(f) && !env.OLD_READBACK);
    return Object.fromEntries(Object.entries(r).filter(([f]) =>
      !q.fields || dims.includes(f) || (isDate(f) ? dateOk(f) : keep.includes(f))));
  });
}

globalThis.fetch = async (url, opt = {}) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/v[\d.]+\//, '');
  const q = Object.fromEntries(u.searchParams);
  if (opt.method === 'POST') { calls.post++; const id = `job${++n}`; jobs[id] = q; return json({ report_run_id: id }); }
  calls.get++;
  if (path === 'act_1') return json({ name: 'Career180', currency: 'EGP', timezone_name: 'Africa/Cairo' });
  if (jobs[path]) return json({ async_status: env.JOB_FAIL && jobs[path].level === env.JOB_FAIL ? 'Job Failed' : 'Job Completed', async_percent_completion: 100 });
  const jm = path.match(/^(job\d+)\/insights$/);
  if (jm) return json({ data: rows({ ...jobs[jm[1]], fields: q.fields }, env.ASYNC_BROKEN === '1', true) });
  if (path === 'act_1/insights' && q.date_preset && q.level === 'campaign') return json({ data: [{ campaign_id: 'c1', reach: '777' }] });
  if (path === 'act_1/insights' && q.date_preset) return json({ data: [{ reach: '1000', frequency: '2' }] });
  if (path === 'act_1/insights') {
    const t = JSON.parse(q.time_range);
    return json({ data: rows(q, q.time_increment === '1' || (env.BAD_PERDAY && t.since === t.until)) });
  }
  if (path.endsWith('/adsets') && env.ADSETS_FAIL) return json({ error: { code: 100, message: 'Tried accessing nonexisting field (simulated)' } }, 400);
  if (path.endsWith('/adsets')) return json({ data: [{ id: 's1', campaign_id: 'c1', optimization_goal: 'THRUPLAY', effective_status: 'ACTIVE' }] });
  if (/\/(campaigns|ads|customconversions)$/.test(path)) return json({ data: [] });
  return json({ error: { code: 100, message: `unmocked ${path}` } }, 400);
};
process.on('exit', () => console.log('Mock API calls:', JSON.stringify(calls)));
