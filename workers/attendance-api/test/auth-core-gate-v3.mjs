// Independent synthetic verification only. Never deploy this file or use production credentials.
// Requires Node.js 24 only. No external OpenSSL executable, test account, network, or key files.
// Usage: node DONGBAEK_ATTENDANCE_CORE_GATE_V2.mjs <workers/attendance-api directory>
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { generateKeyPairSync, sign, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2] || '.');
const entry = pathToFileURL(join(root, 'src', 'index.ts')).href;
const temp = mkdtempSync(join(tmpdir(), 'attendance-core-'));
const results = [];
let db;
const check = (name, passed, detail = '') => {
  const status = passed === null ? 'BLOCKED' : passed ? 'PASS' : 'FAIL';
  results.push({ name, status, detail });
  console.log(`${status} | ${name} | ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};
registerHooks({ resolve(specifier, context, next) {
  if (specifier === './calculations') return next('./calculations.ts', context);
  return next(specifier, context);
}});
try {
  // Test-only self-signed X.509 fixture. Both RSA keys live only in process memory.
  // Build the certificate using DER and Node's built-in crypto; no executable or CA required.
  const { privateKey, publicKey: rsaPublicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  function der(tag, content) {
    content = Buffer.from(content);
    let length;
    if (content.length < 128) length = Buffer.from([content.length]);
    else {
      const octets = [];
      for (let n = content.length; n > 0; n = Math.floor(n / 256)) octets.unshift(n % 256);
      length = Buffer.from([128 | octets.length, ...octets]);
    }
    return Buffer.concat([Buffer.from([tag]), length, content]);
  }
  const concat = (...parts) => Buffer.concat(parts);
  const seq = (...parts) => der(0x30, concat(...parts));
  const alg = seq(der(0x06, Buffer.from('2a864886f70d01010b', 'hex')), der(0x05, Buffer.alloc(0)));
  const commonName = seq(der(0x31, seq(der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from('attendance-synthetic', 'utf8')))));
  const utcTime = ms => der(0x17, Buffer.from(new Date(ms).toISOString().slice(2, 19).replace(/[-:T]/g, '') + 'Z', 'ascii'));
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([1])),
    alg, commonName,
    seq(utcTime(Date.now() - 86400000), utcTime(Date.now() + 86400000)),
    commonName,
    rsaPublicKey.export({ type: 'spki', format: 'der' })
  );
  const signedCert = seq(tbs, alg, der(0x03, concat(Buffer.from([0]), sign('sha256', tbs, privateKey))));
  const cert = '-----BEGIN CERTIFICATE-----\n' + signedCert.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n';
  const parsedCert = new X509Certificate(cert);
  if (!parsedCert.verify(rsaPublicKey) || !parsedCert.checkPrivateKey(privateKey)) throw new Error('Synthetic X.509 fixture self-check failed');
  console.log('NOTE | genuine locally generated X.509 certificate passed self-check; only synthetic RSA key used');
  const publicKey = parsedCert.publicKey.export({ type: 'spki', format: 'pem' });
  const dbPath = join(temp, 'fixture.sqlite');
  db = new DatabaseSync(dbPath);
  for (const file of readdirSync(join(root, 'migrations')).filter(x => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(root, 'migrations', file), 'utf8'));
  const foreignKeys = db.prepare('PRAGMA foreign_key_check').all();
  const parents = db.prepare('PRAGMA foreign_key_list(break_records)').all();
  const referencedTablesExist = parents.every(x => Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(x.table)));
  check('foreign keys and break_records parent', foreignKeys.length === 0 && referencedTablesExist, { violations: foreignKeys.length, parents: parents.map(x => x.table) });
  let barrier = null;
  const DB = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() {
          const value = db.prepare(sql).get(...args) ?? null;
          if (barrier?.match(sql)) { const b = barrier; b.reads++; await b.wait; }
          return value;
        },
        all() { return { results: db.prepare(sql).all(...args) }; },
        run() { return { success: true, meta: db.prepare(sql).run(...args) }; },
      };
    },
    batch(statements) {
      db.exec('BEGIN');
      try { const out = statements.map(x => x.run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  const project = 'demo-dongbaek-attendance';
  const env = { DB, FIREBASE_PROJECT_ID: project, FIREBASE_JWKS_URL: 'http://synthetic.invalid/keys' };
  let keyFormat = cert;
  // No real network calls, Firebase accounts, tokens or infrastructure.
  globalThis.fetch = async () => Response.json({ local: keyFormat }, { headers: { 'cache-control': 'max-age=3600' } });
  const enc = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  function token(sub, role = 'worker', email = 'worker@example.test', verified = true) {
    const now = Math.floor(Date.now() / 1000);
    const input = enc({ alg: 'RS256', kid: 'local' }) + '.' + enc({ sub, role, email, email_verified: verified, aud: project, iss: 'https://securetoken.google.com/' + project, iat: now-10, auth_time: now-20, exp: now+3600 });
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
  }
  const admin = token('administrator', 'admin'), worker = token('uid-approved'), disabled = token('uid-disabled'), other = token('uid-other'), newcomer = token('uid-new');
  const supportOrigin = 'https://support.dong100.org', adminOrigin = 'https://admin.dong100.org';
  let api = (await import(entry + '?cert')).default;
  async function request(path, jwt, body, origin = supportOrigin, method = body === undefined ? 'GET' : 'POST') {
    const headers = { Origin: origin, 'Content-Type': 'application/json', ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}) };
    const response = await api.fetch(new Request('https://synthetic.invalid' + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env);
    return { status: response.status, cors: response.headers.get('access-control-allow-origin'), body: await response.json().catch(() => ({})) };
  }
  const certResponse = await request('/me', worker);
  check('X.509 valid signed token', certResponse.status === 200, certResponse.status);
  // If the X.509 implementation fails, use synthetic SPKI ONLY for isolated downstream route testing.
  // The failure above remains a release blocker. No product source/config is changed.
  if (certResponse.status !== 200) {
    keyFormat = publicKey;
    api = (await import(entry + '?spki')).default;
    console.log('NOTE | continuing downstream tests using mock SPKI key response only');
  }
  const nowIso = new Date().toISOString();
  const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()).slice(0, 7);
  const insertWorker = db.prepare('INSERT INTO workers(worker_id,firebase_uid,active,attendance_enabled,created_at,updated_at) VALUES (?,?,?,?,?,?)');
  for (const [id, uid, active, enabled] of [['w-approved','uid-approved',1,1],['w-disabled','uid-disabled',1,0],['w-other','uid-other',1,1],['w-admin','administrator',1,0],['w-inactive','uid-inactive',0,1]]) insertWorker.run(id,uid,active,enabled,nowIso,nowIso);
  db.prepare('INSERT INTO attendance_admin_access(admin_uid,email,active,granted_at,updated_at) VALUES (?,?,?,?,?)').run('administrator','worker@example.test',1,nowIso,nowIso);
  check('no token denied', (await request('/attendance/start', null, {})).status === 401);
  const parts = worker.split('.'); parts[1] = enc({ ...JSON.parse(Buffer.from(parts[1], 'base64url').toString()), role: 'admin' });
  check('tampered token denied', (await request('/me', parts.join('.'))).status === 401);
  for (const [label, jwt] of [['disabled worker',disabled],['admin without attendance permission',admin],['inactive worker',token('uid-inactive')],['unlinked worker',newcomer]]) {
    check(label + ' denied', (await request('/attendance/start', jwt, {})).status === 403);
  }
  const invite = await request('/admin/invitations', admin, { workerId: 'w-new', email: 'worker@example.test', expiresAt: new Date(Date.now()+86400000).toISOString() }, adminOrigin);
  check('admin issues invite', invite.status === 201 && typeof invite.body.token === 'string', invite.status);
  check('invite response CORS', invite.cors === adminOrigin, invite.cors);
  if (invite.body.token) {
    const accepted = await request('/invitations/accept', newcomer, { token: invite.body.token });
    const linked = db.prepare("SELECT firebase_uid,attendance_enabled FROM workers WHERE worker_id='w-new'").get();
    check('first verified invite accepts and links UID', accepted.status === 200 && linked?.firebase_uid === 'uid-new' && linked?.attendance_enabled === 1, accepted.status);
    if (accepted.status === 200) {
      const repeat = await request('/invitations/accept', newcomer, { token: invite.body.token });
      check('invite cannot be used twice', repeat.status === 409 || repeat.status === 410, repeat.status);
    } else check('invite cannot be used twice', null, 'NOT RUN: first acceptance failed');
  }
  const fakeDate = '2000-01-01T00:00:00Z';
  const first = await request('/attendance/start',worker,{startedAt:fakeDate,workerId:'w-other'});
  const saved = db.prepare("SELECT worker_id,started_at_utc FROM service_records WHERE record_id=?").get(first.body.recordId || '');
  check('start saved by server for own worker', first.status === 201 && saved?.worker_id === 'w-approved' && saved?.started_at_utc === first.body.startedAt && Date.parse(saved.started_at_utc) > Date.now()-15000, first.status);
  check('start response CORS',first.cors === supportOrigin,first.cors);
  db.close(); db = new DatabaseSync(dbPath);
  api = (await import(entry + '?restart')).default;
  const restored = await request('/attendance/current', worker);
  check('DB reopen and fresh Worker restore same record',restored.status === 200 && restored.body.current?.record_id === first.body.recordId && restored.body.current?.started_at_utc === first.body.startedAt,restored.status);
  check('current response CORS',restored.cors === supportOrigin,restored.cors);
  const isolated = await request('/attendance/month?month='+month+'&workerId=w-approved',other);
  check('other worker cannot read target record',isolated.status === 403 || (isolated.status === 200 && isolated.body.workerId === 'w-other' && !isolated.body.records?.some(x=>x.record_id===first.body.recordId)),isolated.status);
  const adminRead = await request('/attendance/month?month='+month+'&workerId=w-approved',admin,undefined,adminOrigin);
  check('authorized admin can read selected record', adminRead.status === 200 && adminRead.body.records?.some(x=>x.record_id===first.body.recordId),adminRead.status);
  const endBody = { recordId:first.body.recordId, endedAt:fakeDate, breakMinutes:30 };
  const ended = await request('/attendance/end',worker,endBody);
  const closed = db.prepare("SELECT ended_at_utc,break_minutes,status FROM service_records WHERE record_id=?").get(first.body.recordId || '');
  check('end saved by server, no device time or break deduction', ended.status===200 && closed?.status==='closed' && closed?.break_minutes===0 && closed?.ended_at_utc===ended.body.endedAt && Date.parse(closed.ended_at_utc)>Date.now()-15000,ended.status);
  check('end response CORS',ended.cors===supportOrigin,ended.cors);
  for (const origin of [supportOrigin,adminOrigin,'https://untrusted.example.test']) {
    const pre = await request('/attendance/start',null,undefined,origin,'OPTIONS');
    const me = await request('/me',worker,undefined,origin);
    const expected = origin === 'https://untrusted.example.test' ? null : origin;
    check('preflight and GET CORS '+origin,pre.cors===expected && me.cors===expected,{preflight:pre.cors,me:me.cors});
  }
  async function race(match, actions) {
    let release;
    const b = { match, reads:0, wait:new Promise(r=>release=r) };
    barrier=b;const jobs=actions();const deadline=Date.now()+2500;
    while(b.reads<2 && Date.now()<deadline) await new Promise(r=>setTimeout(r,1));
    barrier=null;release();return {reads:b.reads, responses:await Promise.all(jobs)};
  }
  const startRace=await race(s=>s.includes('SELECT record_id FROM service_records')&&s.includes("status = 'open'"),()=>[request('/attendance/start',worker,{}),request('/attendance/start',worker,{})]);
  const openCount=()=>db.prepare("SELECT count(*) AS n FROM service_records WHERE worker_id='w-approved' AND status='open'").get().n;
  check('concurrent starts exactly one open record',startRace.responses.filter(x=>x.status===201).length===1 && openCount()===1,{statuses:startRace.responses.map(x=>x.status),openCount:openCount(),interleavedReads:startRace.reads});
  const recordId=startRace.responses.find(x=>x.status===201)?.body.recordId;
  const endRace=await race(s=>s.includes('SELECT record_id, started_at_utc FROM service_records'),()=>[request('/attendance/end',worker,{recordId}),request('/attendance/end',worker,{recordId})]);
  check('concurrent ends exactly one successful response and zero open rows',endRace.responses.filter(x=>x.status===200).length===1 && openCount()===0,{statuses:endRace.responses.map(x=>x.status),openCount:openCount(),interleavedReads:endRace.reads});
  const next=await request('/attendance/start',worker,{});
  const stale=await request('/attendance/end',worker,endBody);
  const nextState=db.prepare('SELECT status FROM service_records WHERE record_id=?').get(next.body.recordId || '');
  check('old end retry cannot close next shift',next.status===201 && nextState?.status==='open',{startStatus:next.status,retryStatus:stale.status,nextState:nextState?.status});
  const pending=await request('/admin/invitations',admin,{workerId:'w-approved',email:'worker@example.test',expiresAt:new Date(Date.now()+86400000).toISOString()},adminOrigin);
  const revoke=await request('/admin/workers/revoke',admin,{workerId:'w-approved',reason:'synthetic verification'},adminOrigin);
  const pendingCount=db.prepare("SELECT count(*) AS n FROM invitations WHERE worker_id='w-approved' AND revoked_at IS NOT NULL").get().n;
  check('revoke cancels pending invite',pending.status===201 && revoke.status===200 && pendingCount>0,{pending:pendingCount});
  check('revoked worker cannot start or read month', (await request('/attendance/start',worker,{})).status===403 && (await request('/attendance/month?month='+month,worker)).status===403);
  const issue = (workerId, email='fresh@example.test', firebaseUid) => request('/admin/invitations',admin,{workerId,email,firebaseUid,expiresAt:new Date(Date.now()+86400000).toISOString()},adminOrigin);
  const fresh = await issue('fresh-worker');
  const freshToken = fresh.body.token;
  const unverified = await request('/invitations/accept',token('fresh-uid','worker','fresh@example.test',false),{token:freshToken});
  const wrongEmail = await request('/invitations/accept',token('fresh-uid','worker','wrong@example.test'),{token:freshToken});
  check('unverified and wrong-email accounts cannot accept',unverified.status===403 && wrongEmail.status===403,{unverified:unverified.status,wrongEmail:wrongEmail.status});
  const freshRecord = db.prepare("SELECT firebase_uid, attendance_enabled FROM workers WHERE worker_id='fresh-worker'").get();
  check('denied accepts leave UID and permission unmodified', freshRecord?.firebase_uid===null && freshRecord?.attendance_enabled===0, freshRecord);
  const newer = await issue('fresh-worker');
  const old = await request('/invitations/accept',token('fresh-uid','worker','fresh@example.test'),{token:freshToken});
  check('reissue invalidates prior pending link',newer.status===201 && old.status===410,old.status);
  const signedNew = token('fresh-uid','worker','fresh@example.test');
  const acceptRace = await race(s=>s.includes('SELECT invitation_id, worker_id, invited_email'),()=>[request('/invitations/accept',signedNew,{token:newer.body.token}),request('/invitations/accept',signedNew,{token:newer.body.token})]);
  check('concurrent accepts link exactly once',acceptRace.responses.filter(x=>x.status===200).length===1 && acceptRace.reads===2,acceptRace.responses.map(x=>x.status));
  const known = await issue('w-disabled','known@example.test','uid-disabled');
  const wrongKnown = await request('/invitations/accept',token('uid-disabled','worker','wrong@example.test'),{token:known.body.token});
  const unverifiedKnown = await request('/invitations/accept',token('uid-disabled','worker','known@example.test',false),{token:known.body.token});
  check('existing UID must also match verified invited email',wrongKnown.status===403 && unverifiedKnown.status===403,{wrongKnown:wrongKnown.status,unverifiedKnown:unverifiedKnown.status});
  const disabledInvite = await issue('w-inactive','inactive@example.test','uid-inactive');
  const inactive = await request('/invitations/accept',token('uid-inactive','worker','inactive@example.test'),{token:disabledInvite.body.token});
  check('inactive worker cannot activate via new invite',inactive.status===403,inactive.status);
  const extra='https://new-preview.example.test';
  env.ALLOWED_ORIGINS=extra;
  const missingRecord = await request('/attendance/end',signedNew,{},extra);
  check('configured origin receives CORS even on validation errors',missingRecord.status===400 && missingRecord.cors===extra,missingRecord);
  const blocked = await request('/attendance/start',signedNew,{},'https://untrusted.example.test');
  check('untrusted origin rejected before DB mutation',blocked.status===403 && db.prepare("SELECT COUNT(*) AS n FROM service_records WHERE worker_id='fresh-worker'").get().n===0,blocked.status);
  // Stage origin isolation can be exercised without accepting synthetic token for a real Firebase project.
  const stageEnv={DB,FIREBASE_PROJECT_ID:'dongbaek-attendance-test',ALLOWED_ORIGINS:'https://support.dong100.org'};
  const stageSupport='https://dongbaek-attendance-support-staging.pages.dev';
  const stageAdmin='https://dongbaek-attendance-admin-staging.pages.dev';
  const stageCall=(origin,path='/health',method='GET')=>api.fetch(new Request('https://synthetic.invalid'+path,{method,headers:{Origin:origin}}),stageEnv);
  const stageHealth=await stageCall(stageSupport);
  const stageError=await stageCall(stageAdmin,'/me');
  const prodBlock=await stageCall('https://support.dong100.org');
  const unknownHash=await stageCall('https://unknown.dongbaek-attendance-support-staging.pages.dev','/health','OPTIONS');
  check('staging stable origins only; errors receive CORS and production origin denied',stageHealth.status===200 && stageHealth.headers.get('access-control-allow-origin')===stageSupport && stageError.status===401 && stageError.headers.get('access-control-allow-origin')===stageAdmin && prodBlock.status===403 && unknownHash.status===403);
} catch (err) {
  check('harness execution',false,err instanceof Error ? err.message : String(err));
} finally {
  db?.close();
  rmSync(temp,{recursive:true,force:true});
}
console.log(`SUMMARY | ${results.filter(x=>x.status==='PASS').length} PASS / ${results.filter(x=>x.status==='FAIL').length} FAIL / ${results.filter(x=>x.status==='BLOCKED').length} BLOCKED`);
process.exitCode=results.some(x=>x.status!=='PASS')?1:0;
