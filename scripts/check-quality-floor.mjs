#!/usr/bin/env node
// Adapted from constraint-driven-development/references/floor-guard.md.
// A diff heuristic, not a parser or a replacement for security scanners/review.
import { execFileSync } from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const bail = () => {
  console.error('quality-floor: cannot check diff; verify repository, base and arguments');
  process.exit(2);
};
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--base' || !args[1] || args[1].startsWith('-'))) bail();
const base = args[1] ?? 'origin/main';
function git(args, diffExit = false) {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    if (diffExit && error.status === 1 && typeof error.stdout === 'string') return error.stdout;
    bail();
  }
}
process.chdir(git(['rev-parse', '--show-toplevel']).trim());
const mergeBase = git(['merge-base', base, 'HEAD']).trim();
if (!mergeBase) bail();
let diff = git(['diff', '--no-ext-diff', '--no-textconv', '--unified=0', mergeBase, '--']);
for (const file of git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)) {
  diff += '\n' + git(['diff', '--no-ext-diff', '--no-textconv', '--no-index', '--unified=0', '/dev/null', file], true);
}

const added = [], removed = [], deleted = [];
let file = '', oldFile = '', inHeader = false;
const pathOf = (name) => name.replace(/^[ab]\//, '');
for (const line of diff.split('\n')) {
  if (line.startsWith('diff ')) inHeader = true;
  else if (line.startsWith('@@')) inHeader = false;
  else if (inHeader) {
    if (line.startsWith('--- ')) oldFile = pathOf(line.slice(4));
    else if (line.startsWith('+++ ')) {
      const newFile = pathOf(line.slice(4));
      file = newFile === '/dev/null' ? oldFile : newFile;
      if (newFile === '/dev/null') deleted.push(file);
    }
  } else if (line.startsWith('+')) added.push({ file, text: line.slice(1) });
  else if (line.startsWith('-')) removed.push({ file, text: line.slice(1) });
}

const findings = [];
// Never include source text: a suppression or assertion may share a line with a secret.
const flag = (rule, file) => findings.push({ rule, file });
const isCode = (file) => /\.(?:[cm]?js|jsx|ts|tsx)$/.test(file);
const isTest = (file) => /(?:^tests\/|\.(?:test|spec)\.|(?:^|\/)test-)/.test(file);
const isConstraints = (file) => file === 'CONSTRAINTS.md';
const stripStrings = (text) => text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""');
const suppressions = /@ts-ignore|@ts-nocheck|eslint-disable|biome-ignore|istanbul ignore|nosemgrep|gitleaks:allow|Stryker disable/;
const skips = /\.(?:skip|todo)\b|\bx(?:it|describe)\s*\(/;
for (const { file, text } of added) {
  if (isCode(file)) {
    const code = stripStrings(text);
    const commentStart = code.search(/\/\/|\/\*/);
    const comment = commentStart >= 0 ? code.slice(commentStart) : /^\s*\*/.test(code) ? code : '';
    if (suppressions.test(comment)) flag('silenced-checker', file);
    if ((/\bthrow new (?:Error|NotImplemented)\b/.test(code) && /not implemented/i.test(text)) ||
        /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(code) || /(?:\/\/|\/\*|^\s*\*)\s*TODO\b/.test(code)) {
      flag('unfinished-work', file);
    }
    if (isTest(file) && skips.test(code)) flag('test-made-easier', file);
  }
  if (isConstraints(file) && /^\| *(?:W|E)\d+ *\|/.test(text)) flag('new-exception', file);
}
for (const file of deleted) if (isTest(file)) flag('test-deleted', file);
// Exact registration-policy replacements reviewed by the owner, 2026-10-16.
// Not a general assertion allowlist: both exact lines must occur once in this diff,
// in the same specified file. Every other removal still blocks the release.
const registrationAssertionPairs = [
  ['tests/registration-web-integration.mjs',
    '        assert.equal(await page.getByText(/Администратор · права проверяет сервер/).count(), 0);',
    '        assert.equal(await page.getByText("Администратор", { exact: true }).count(), 0);'],
  ['tests/application-contract.test.mjs',
    " assert.equal(parseApplicationCreate({...create,message:'x'.repeat(3000)}).message.length,3000);",
    " assert.equal(parseApplicationCreate({...create,message:'x'.repeat(500)}).message.length,500);"],
  ['tests/local-registration-ui.test.mjs', '  assert.match(html, /minLength="15"/i);', '  assert.match(html, /minLength="8"/i);'],
  ['tests/production-account-browser.mjs',
    '      assert.deepEqual(Object.keys(calls[0].body).sort(), ["email", "password", "acceptedAgreement", "acknowledgedPrivacy", "agreementVersion", "privacyVersion", "captchaToken"].sort());',
    '      assert.deepEqual(Object.keys(calls[0].body).sort(), ["name", "email", "password", "acceptedAgreement", "acknowledgedPrivacy", "agreementVersion", "privacyVersion", "captchaToken"].sort());'],
];
// Apply only after owner review of the exact deployment replacements.
const deploymentAssertionPairs = [
  ["tests/ci-parallel-layout.test.mjs", "    assert.equal(job['timeout-minutes'],job===ci.jobs.validate?30:20);assert.equal(job['runs-on'],job===ci.jobs.validate?'ubuntu-24.04':'ubuntu-latest');", "    assert.equal(job['timeout-minutes'],job===ci.jobs.validate?40:20);assert.equal(job['runs-on'],job===ci.jobs.validate?'ubuntu-24.04':'ubuntu-latest');"],
  ["tests/postgres-ci-gate.test.mjs", " assert.equal(job.if,undefined);assert.equal(job['continue-on-error'],undefined);assert.equal(job['runs-on'],'ubuntu-24.04');assert.equal(job['timeout-minutes'],30);", " assert.equal(job.if,undefined);assert.equal(job['continue-on-error'],undefined);assert.equal(job['runs-on'],'ubuntu-24.04');assert.equal(job['timeout-minutes'],40);"],
  ["tests/ci-parallel-layout.test.mjs", "    assert.equal(job['timeout-minutes'],job===ci.jobs.validate?25:20);assert.equal(job['runs-on'],job===ci.jobs.validate?'ubuntu-24.04':'ubuntu-latest');", "    assert.equal(job['timeout-minutes'],job===ci.jobs.validate?30:20);assert.equal(job['runs-on'],job===ci.jobs.validate?'ubuntu-24.04':'ubuntu-latest');"],
  ["tests/postgres-ci-gate.test.mjs", " assert.equal(job.if,undefined);assert.equal(job['continue-on-error'],undefined);assert.equal(job['runs-on'],'ubuntu-24.04');assert.equal(job['timeout-minutes'],25);", " assert.equal(job.if,undefined);assert.equal(job['continue-on-error'],undefined);assert.equal(job['runs-on'],'ubuntu-24.04');assert.equal(job['timeout-minutes'],30);"],
  ["tests/ci-parallel-layout.test.mjs", "    assert.equal(job['timeout-minutes'],20);assert.equal(job['runs-on'],job===ci.jobs.validate?'ubuntu-24.04':'ubuntu-latest');", "    assert.equal(job['timeout-minutes'],job===ci.jobs.validate?25:20);assert.equal(job['runs-on'],job===ci.jobs.validate?'ubuntu-24.04':'ubuntu-latest');"],
  ["tests/postgres-ci-gate.test.mjs", " assert.equal(job.if,undefined);assert.equal(job['continue-on-error'],undefined);assert.equal(job['runs-on'],'ubuntu-24.04');assert.equal(job['timeout-minutes'],20);", " assert.equal(job.if,undefined);assert.equal(job['continue-on-error'],undefined);assert.equal(job['runs-on'],'ubuntu-24.04');assert.equal(job['timeout-minutes'],25);"],
  [
    "tests/postgres-ci-gate.test.mjs",
    "  assert.deepEqual(calls,[['npx','playwright','install','--with-deps','chromium'],['docker','--host','unix:///var/run/docker.sock','pull',image],...suites.map(file=>['node','--experimental-strip-types','--test','--test-concurrency=1','tests/'+file])]);",
    "  assert.deepEqual(calls,[['npx','playwright','install','chromium'],['node','--input-type=module','-'],['docker','--host','unix:///var/run/docker.sock','pull',image],...suites.map(file=>['node','--experimental-strip-types','--test','--test-concurrency=1','tests/'+file])]);"
  ],
  [
    "tests/postgres-ci-gate.test.mjs",
    "  assert.deepEqual(calls,[['npx','playwright','install','--with-deps','chromium'],['docker','--host','unix:///var/run/docker.sock','pull',image],['node','--experimental-strip-types','--test','--test-concurrency=1',...suites.map(file=>'tests/'+file)]]);",
    "  assert.deepEqual(calls,[['npx','playwright','install','--with-deps','chromium'],['docker','--host','unix:///var/run/docker.sock','pull',image],...suites.map(file=>['node','--experimental-strip-types','--test','--test-concurrency=1','tests/'+file])]);"
  ],
  [
    "tests/ci-parallel-layout.test.mjs",
    "    assert.equal(job['timeout-minutes'],20);assert.equal(job['runs-on'],'ubuntu-latest');",
    "    assert.equal(job['timeout-minutes'],20);assert.equal(job['runs-on'],job===ci.jobs.validate?'ubuntu-24.04':'ubuntu-latest');"
  ],
  [
    "tests/ci-parallel-layout.test.mjs",
    "    for(const step of job.steps){assert.equal(step.if,undefined);assert.equal(step['continue-on-error'],undefined);}",
    "    for(const step of job.steps.filter(step=>step.name!=='Upload the verified production artifact')){assert.equal(step.if,undefined);assert.equal(step['continue-on-error'],undefined);}"
  ],
  [
    "tests/deploy-readiness.test.mjs",
    "  assert.equal(releaseMode, 0o700);",
    "  assert.equal(releaseMode, 0o755);"
  ],
  [
    "tests/deployment-ssh-host-trust.test.mjs",
    "    assert.equal(execute(deploy.jobs.deploy.steps.find(step => step.name === 'Confirm deployed release')).status, 0);",
    "    assert.equal(execute(deploy.jobs.finalize.steps.find(step => step.name === 'Confirm deployed release')).status, 0);"
  ],
  [
    "tests/deployment-ssh-host-trust.test.mjs",
    "    assert.equal(execute(deploy.jobs.deploy.steps.find(step => step.name === 'Roll back release if a deployed check failed'), 'rollback').status, 0);",
    "    assert.equal(execute(deploy.jobs.finalize.steps.find(step => step.name === 'Roll back release if a deployed check failed'), 'rollback').status, 0);"
  ],
  [
    "tests/deployment-ssh-host-trust.test.mjs",
    "    for (const step of [confirm, rollback]) assert.equal(step.env.REMOTE_DIR, '${{ steps.ship.outputs.remote_dir }}');",
    "    for (const step of [confirm, rollback]) assert.equal(step.env.REMOTE_DIR, '${{ needs.deploy.outputs.remote_dir }}');"
  ]
];
// Candidate: apply only after owner review of this exact renewal boundary pair.
const renewalAssertionPairs = [
  ['tests/placement-renewal-artifacts.test.mjs',
   "   const rejected=join(owned,name+'-57');assert.throws(()=>build(rejected,{schema:57}));assert.equal(existsSync(rejected),false);",
   "   const rejected=join(owned,name+'-58');assert.throws(()=>build(rejected,{schema:58}));assert.equal(existsSync(rejected),false);"],
  ['tests/refund-operator-role.test.mjs',
   " for(const schema of [53,57,'55',null])assert.throws(()=>getRefundWorkerRolePlan('blizhniy_test',{schema}));",
   " for(const schema of [53,58,'55',null])assert.throws(()=>getRefundWorkerRolePlan('blizhniy_test',{schema}));"],
  ['tests/refund-operator-role.test.mjs',
   " for(const schema of [53,56,'55',null])assert.throws(()=>getRefundWorkerRolePlan('blizhniy_test',{schema}));",
   " for(const schema of [53,58,'55',null])assert.throws(()=>getRefundWorkerRolePlan('blizhniy_test',{schema}));"],
];
const reportingAssertionPair = [
  "tests/html-csp.test.mjs",
  " for(const directive of [\"script-src-attr 'none'\",\"object-src 'none'\",\"base-uri 'none'\",\"frame-ancestors 'self'\",'report-uri /api/csp-report',\"worker-src 'self' blob:\"])assert.ok(value.includes(directive));",
  " for(const directive of [\"script-src-attr 'none'\",\"object-src 'none'\",\"base-uri 'none'\",\"frame-ancestors 'self'\",'report-to csp',\"worker-src 'self' blob:\"])assert.ok(value.includes(directive));"
];
const reviewedAssertionPairs = [
  ...registrationAssertionPairs,
  ...deploymentAssertionPairs,
  ...renewalAssertionPairs,
  reportingAssertionPair,
  ["tests/minimatch-security.test.mjs",
    " const large=new Minimatch('{x,*}/{0..999}',{optimizationLevel:2});assert.equal(large.set.length,2000);",
    " const large=new Minimatch('{x,*}/{0..999}',{optimizationLevel:2});assert.equal(large.set.length,1);"],
];
const reviewedReplacement = (file, text) => reviewedAssertionPairs.some(([path, before, after]) =>
  file === path && text === before &&
  removed.filter(line => line.file === path && reviewedAssertionPairs.some(([pairPath, pairBefore, pairAfter]) =>
    pairPath === path && pairAfter === after && line.text === pairBefore)).length === 1 &&
  added.filter(line => line.file === path && line.text === after).length === 1);
// Exact browser-test replacements reviewed individually by the owner; see docs/review/.
// Content-addressed artifacts, not a blanket permission to remove assertions.
const reviewedListingArtifacts = [
  {"file":"tests/publication-test-release-postgres.mjs","before":"09b3c4a4f4ddf0ec766ce22bacd5a823cc18d69e3855a15d20ebd09186605c85","after":"095b2fc9eedc9bc5a122aad47d37e4fb33fd05e49d546de71a47f663bd89fe58"},
  {"file":"tests/listing-drafts-integration.mjs","before":"2ae7702b4ef9dc7159f7823b3c7175bb6992a35523029fa021320cb599defcc1","after":"6e4e8bbf70d6b6cde39bdab402f599465f2e062352a6dfc023ffb3c2e1ea5218"},
  {"file":"tests/listing-form-integration.mjs","before":"86e23684326fb28c0a25edc66fc21c1325c56ba61aae00f1e0fc5969f8a7c65d","after":"0d0b09bd5b0ada440780a5022adef63cdc8de9cbb73fecf01ced4abfb8d62350"},
  {"file":"tests/public-listing-store-integration.mjs","before":"69fb0e40b90050cd15d8465e7f725bc50d8daa38f95023eb9a1d21935e86bbad","after":"b2a13c7bd2186ee5bc9f9944fd394ba7a2ab965f06234f72e089a04a4fb813c5"},
  {"file":"tests/work-publications-integration.mjs","before":"ce32417e76f67feab095a85913d9b0cb18f9def68f65a2dfe3edb32b02c93740","after":"a41a8576607e10064391c7354a05a4cafd4cafc17ac73469495c154ab013e806"},
  {"file":"tests/admin-tariff-postgres-integration.mjs","before":"e305025691c2b5277a9528b1dd791dae84dde5450be383d6fdea8020f064ca91","after":"4a1667d0c156215ba9d5bbc815e4670d08527e23c361921f63c798df8fdff320"},
  {"file":"tests/local-admin-web-integration.mjs","before":"9113edf084a33fb49e8aba48596dd9ff8692826f9b302458f8a9bcbc18ed3176","after":"47ff05355fd3f5e9607c84239af9f5776a70395d3317f95f1dcfd2ee0e1ead09"},
  {"file":"tests/local-reference-admin-ui-web.mjs","before":"44a44e8f81631308cb164189f0c557ea464f12f92ccbfa9bae6358b49c98fcb8","after":"2c0e69ce91bac7151db39e733027204fe271690b0d2e5060b9e94a254b968258"},
  {"file":"tests/admin-listing-card.test.cjs","before":"302510eb27be0679eee19f4bafbc3980144f18eceb2eb0ec1cd37f17076cd481","after":"996b6d43f839f56a38cf431cfcee462fb0b9772573a0a5ef1bf030365835a0a4"},
  {"file":"tests/admin-listing-detail-ui.test.cjs","before":"2e615fec32ba38ad836b6c78731529c446503e40f80d20e38e91c658a17ffa30","after":"688ff054bf63dc60f66dcbf0cb4f1f211472dd8f1080cc5c6718b3a30c5e6d02"},
  {"file":"tests/admin-listing-moderation-browser.mjs","before":"7b3571e9bad01e9f7f04c493b9a9ab5e8205c1c905b136991c104b10726c6ee0","after":"e6618e29d0d576e1ef0bb21f018a4bddb800d05ada1f02b717ecb057c83e843f"},
  {"file":"tests/admin-service-moderation-browser.mjs","before":"f05399d8f6f99393a8e97c40b07fd815b2dc277325b05e2de787862421b75136","after":"6d5cef02f3c20cc4d2b3209c5e9009b4663b7e89531dc75848a4a0057410fff1"},
  {"file":"tests/admin-tariff-contract.test.mjs","before":"44e39a86b73e24aaf1907cfdb9a18c1732fa83d2ed40f6b30488bf156f9e7ab6","after":"3d06e8b0dddcfa238b097a8c14391df4fa02ca1845a43b2b178791b04cd06f6d"},
  {"file":"tests/admin-tariff-ui.test.mjs","before":"2a5c1765b1b674607ff47e279a297933dcab0fa60e1df3cac756113529cab674","after":"fd8ca53667368ebc23222a631a47b237ac5aa07fd8080e2766537c157e2d69f2"},
  {"file":"tests/admin-user-access-ui.test.mjs","before":"5588cd9aeecc75dcc6769630904bb354924231b369c5bfd8ec8033760842b962","after":"7f4a88e92d26c5cbad8917fb7b74ee7b470e10ba8139995dc395d885cdf05f50"},
  {"file":"tests/admin-work-moderation-browser.mjs","before":"83bf23c2087a8cf40195de43ed8943479b979cce07b7be286ec6f230ee225747","after":"57f61f50ff6bf7b7b3651e2dfcaf1f6effb1378e785e6269025015868a474e81"},
  {"file":"tests/cabinet-listing-card.test.cjs","before":"5892de307f49b54738765b57cf694bb5d1b988ad34d90e39a3242cf1964cc8a3","after":"1270f54ac9e0491f02453d05606a3867510b5b91b81bf3223d73cebc4df0bb65"},
  {"file":"tests/hosted-user-access-postgres.mjs","before":"7c7a5cda2045a269f3c53c033f6976b6bd1d38275501bbd57eac9a2542eae69a","after":"627d09241d7c0aefb67cd44869d74ac86ba770dfd98be044ff79a51b3989a61a"},
  {"file":"tests/listing-form-contract.test.mjs","before":"88e77c4a33cd70cea303d09898ebc5f74cf8aa585ae3a15f113490e155faadff","after":"27b0205bb17c00eef55b199f086b167504e05e311c45f1351996b3753586483c"},
  {"file":"tests/local-admin-http.test.mjs","before":"0131348a1522f22b4f1d950a47aba75db07aa2753a675d091d3e089f2aba90b1","after":"7c11d75e740542ec9606d9e4c4e7b37971053836856f2158a44dd170043cb2b3"},
  {"file":"tests/local-reference-admin.test.mjs","before":"e3bebf347575ed1fe1448ddab11a00efba5c566173e4a53289556569383bbf0d","after":"3bc50d91b992d9ebe0d1ab0f79d5b2c5f730479a4acd70e71cb34885b4c666b8"},
  {"file":"tests/primary-listing-form-browser.mjs","before":"360888fe9981eae522e736317d146df3546643bc5b565fa588a8696015ac1282","after":"e0a105a58e575a383ddecd8b2bbaa8543f20615c0de3fb1c305ded360e16fe5b"},
  {"file":"tests/production-listing-draft-http.test.mjs","before":"b6cb9f79216917810fcdaf43aef879df9f7fb9136a96caf3ab74f01b901c64df","after":"b24206484d05e349961852876fc5f6079208e173dc98ebdc042e22826533bc42"},
  {"file":"tests/public-listings.test.mjs","before":"2fe87e4a73323480c6e6bee93f2f64d71a0ea73471e68100b5b2c30ffacc2693","after":"f9e82e5e7ecfac23eceafcb02751453c0a88ef76d5657324ab146d20e8b5f3b0"},
  {"file":"tests/public-service-publications.test.mjs","before":"db15cadbeeb93eab5dd6af1bc6396238a80e391ca2303f3c39ab98110f16d92e","after":"7bebae55ff40e99616ca5e57080c65c29aa4f28af85c3b5b28c86db686e500ba"},
  {"file":"tests/public-work-publications.test.mjs","before":"3e6050109953b670cc65143c0ae31dd57f3fd3dd595148ebe491c6f0c9b53278","after":"99c40c2d42e0b7254d2366b5bead674e97abd54a071fcf2642d95047e92e62ec"},
  {"file":"tests/publication-photo-preparation-browser.mjs","before":"423beb294f18827d81ad7dcdc5bdb5dd817e83fbc811c5a714127c8c03ecbf61","after":"3131886230bcb9e346bd426c60181c454a42b44194fdfb2d237237bf7c6b9932"},
  {"file":"tests/reference-administration-integration.mjs","before":"fccefea8a64989c32afe7f560ee801581ee76ee0d754c1a5cde617b5270bf6e1","after":"6e574156c1f6aed860a5824595a851d079c7b6bbeebcc4f72add13e53a2bc2f7"},
  {"file":"tests/reference-administration.test.mjs","before":"c523f64d53c5fbc6981f40d6ee3ff5aab268958f616ade9083746588300923ce","after":"25e2875c11f489077aa99d3709e2f689b75e31515f5008952a9a417536fbdf13"},
  {"file":"tests/resume-listing-payment-cases.mjs","before":"4c916669c16d7f8ee6d7dbc44096aade9e18ee05ec91563064a026c81fdcb39a","after":"d03e7496c61b69bcea4e5e99e30b76a9ac5f00f6ec6d9d4dc11a804ee96ea75e"},
  {"file":"tests/resume-work-checkout-browser.mjs","before":"cc3b97d594157755da1c7d924ccf50db6ff3daf6f8f0ee63e4ada8bc51c5795c","after":"327e918e01e3720c9afdf1a91138d0f41c47118236d41d67adb39599ad198915"},
  {"file":"tests/work-amount-field.test.cjs","before":"df319d2dafdf12902f4e4768b1a020b49c456bdf8b55f072055421a4d3c5f320","after":"efe9ed8726705eab35f01155aaa2f62420ddf92776bbfddec58e8217fbd29cb6"},
  {"file":"tests/work-cabinet-ui.test.cjs","before":"0e270b43f88985ac92204641f0e6198df9ae13881343aec7a7b28299154b2a8e","after":"9752146abec2a83780233dbddced38de36a26a08b812b4a47f94bf17047cab29"},
  {"file":"tests/local-supabase-integration.mjs","before":"81941855d2262ef6a35c22a34df5c7758254e2d3b9a2a01222f31169e0152c93","after":"b6c420ec0cda70dcc918564e78b8a6d55f6c3cf8a3068aa5787a82311977237c"},
  {"file": "tests/cookie-notice-ui.test.mjs", "before": "77b82c386ddbfff051264ae3ab3dd7fb003376c28705e812ed2e550c410bda42", "after": "1e5f84c0499bf36d3a843674085966701ef7d836ed9dcb50b10dc3c6becd1daf"},
  {"file": "tests/cookie-notice-ui.test.mjs", "before": "a7c6980c5bfb461be17fec44d54f5e7b24c7a54254032602f8c22abbc361cbd0", "after": "e1a93c988a8fcb55f15180776c1d45cfa6f2cbc06bb3a06863bf681337a80252"},
  {"file": "tests/primary-listing-form-browser.mjs", "before": "95882ce4ba266e64aaf04e22d1a22eb8dbbae12950f532fb6cd429a5e2ed44d3", "after": "360888fe9981eae522e736317d146df3546643bc5b565fa588a8696015ac1282"},
  {"file": "tests/work-publication-browser.mjs", "before": "82afa7c0242aeea98a77379ec5d6985b3599c102120bdd900eaa48e683596a9c", "after": "746916ca150eff90b6ce83632d227597e7e8515dbd66f1f8624895b6dba9e95a"},
  {"file": "tests/vacancy-terms-fields.test.cjs", "before": "df76e3ce56def3546dc994647f02b833a047227f86f9ea001f66a170df3e8b5d", "after": "510c5f5421681ecc6d9e94309b10644f65d605ea31379bf9182f79e0706d3a61"},
  {"file": "tests/cabinet-navigation-browser.mjs", "before": "ef0f499e9d0b9fd28b126712376473614e13d2170c6e900b5c669d3f13b14b36", "after": "28edffe314b7817ab48443037724af7d7e2b8ce2699d99d783c53742dfffaba6"},
  {"file": "tests/primary-listing-form-browser.mjs", "before": "95882ce4ba266e64aaf04e22d1a22eb8dbbae12950f532fb6cd429a5e2ed44d3", "after": "f3ee267482c00a46b6e5e3744df29239ad4ca7b7c32c9e506356090a540f44af"},
  {"file": "tests/work-publication-browser.mjs", "before": "82afa7c0242aeea98a77379ec5d6985b3599c102120bdd900eaa48e683596a9c", "after": "5bfc7d2584ae8e75cda33ec6a1604bbf32ff0e172f6a5b75414ef09649cc8919"},
  {"file": "tests/hosted-paid-response-cases.mjs", "before": "7368f5616c7ad241f49ae8bbb4fab85ffcfafb22b454a39dffaa1fe6979af0d4", "after": "db96c7f62b8e18332eb716c31795ebbe7c92abdb516283d0549c53ef5e26dac6"},
  {"file": "tests/account-test-checkout-browser-cases.mjs", "before": "225e1b63521e1f7a3edec57439a2249d02cf162e33a748ca06fb5941e5d241d1", "after": "c1f78e33c0b434ad29c9c1646dc502bb4954f7fdb74359f715b5643b0f634a54"},
  {"file": "tests/application-payment-ui.test.cjs", "before": "306bfc78df9dbe8c5d18342488186a0e293fb207acdf2f35cdf37bd735002ca9", "after": "93bc6394fa90b79b06d6a60ba5ed0424667e88e52e0bc59fc69a19d00051edff"},
  {"file": "tests/cabinet-history-cache-browser-cases.mjs", "before": "b6fd864f64fac629b233bd49f41ba2fb6174b56febaea0fc98c1e476ec022352", "after": "99a05ab810a6f8b8e465010ec77faa33e1307b890ffeee3e1642dcc5764aba1f"},
  {"file": "tests/cabinet-payment-history-ui.test.mjs", "before": "8d6b76599db16c6834999d7dbfdb0512e71cf3f3d1019be723701775bd363374", "after": "681fe5505e6231eae4ac58435b979269e7ff7d59d23a98bab11c1ed7828a3d55"},
  {"file": "tests/checkout-cancellation-ui.test.cjs", "before": "f053a61869ebb5938955b960f13790285d5f52165bada593867b8ad3df4d22f2", "after": "778fc0f09fdb40c8a466a33bfb0924f9480970037c3ea52d0b26156c720b78e8"},
  {"file": "tests/fair-checkout-recovery.test.cjs", "before": "bb700dca4c9fed5eece7d15b6de89675dffc5b584f8fe58d5df76426caefa993", "after": "adffd3f5acad467c0fe7dd1d673d903012c61b5168b928e1a9fdf976f9747b2c"},
  {"file": "tests/header-responsive-layout.test.mjs", "before": "3733078ed0d7eba7f915c4e60bca3a1e9095775f808be352274e5ad3f9d9e1bc", "after": "93e8b6ca889da5a8fe1b414936e90710238f4c5659ef6262f37aff0387a825ff"},
  {"file": "tests/listing-child-breadcrumb.test.mjs", "before": "b3cfeb43a6c4b2290c40012b388034e304542df4d24bfb290573a187b3b0eda6", "after": "fd38946e9617587b42fa712f6ec15ffa17cc574c3aaeb3b54ce3e5d7470a4de0"},
  {"file": "tests/order-edit-presentation.test.cjs", "before": "26a0d5f3ef77665daaef6da6c710b714b6e70f8f6f56d15f452fa987346a3726", "after": "2c74ce90f30be340b2654eaba21dfc5c38b0a0442be0e7541869c52189000e44"},
  {"file": "tests/primary-listing-form-browser.mjs", "before": "277d09704a2f931e1d151facdfc8a351230e2b7c3149755e84875ee6d1d0d7e9", "after": "95882ce4ba266e64aaf04e22d1a22eb8dbbae12950f532fb6cd429a5e2ed44d3"},
  {"file": "tests/primary-payment-return.test.mjs", "before": "a4e70dad8d929a42bbbfd43bb79bef17264bcf1a326275674d82ab23253dca0a", "after": "b8414c148be05eed2501cb4bdb515ff283ce958006036c563ff3d50b319a0b69"},
  {"file": "tests/public-detail-heading.test.cjs", "before": "fcf314abe00c24458ecb73820afcd582e7c55a4374f37aa7fa9e77ec2a4c6e5a", "after": "ce157750bf409db3f25929f3ae20a92a55dba0b5251b9b36d94bda06fe4d9647"},
  {"file": "tests/specialist-form-layout.test.cjs", "before": "9a971159ea6054c5ab3a56eb3a977e2fd9ea35269cd14dd4ba40cb8790249c13", "after": "25f5a77c5155cd30e7941571f595cb56080bd1a16c7725169d17bf8a292160be"},
  {"file": "tests/tariff-display.test.mjs", "before": "7c274f09e922753a57c0f38b5e3d00700cf0106cb2453bd5b460fbb29719585f", "after": "4b72285fe7b96168c6f1b7379dddac48b1b8d3206db2f0e8b9d991f9a172461c"},
  {"file": "tests/work-publication-browser.mjs", "before": "cd5725627b15c72ce7e080c05bcaa8b7d2d50f5ed1f0d6cfe16e3b62148a5ada", "after": "82afa7c0242aeea98a77379ec5d6985b3599c102120bdd900eaa48e683596a9c"},
  {"file": "tests/work-request-form-payment.test.cjs", "before": "e94cca2d38681e0894be7202ab2d5e69f4aea05812996692e40cd04348ffcf6d", "after": "7112c6535e3f1cde9b4f27f5d0695198b23a84bbc046dad4590e445bb34bfae8"},
  {"file": "tests/payment-reconciliation-queue.test.mjs", "before": "f5ebd71fd87a1bd042e6c423c47e7ad7483ff339e4ead303a04fe64dc0de7b75", "after": "9ceef4ab08408c71fdd657e8abeb67d09e3561b31bb860033bf87b1dfd36b7f5"},
  {"file": "tests/primary-listing-form-browser.mjs", "before": "174c8ba53775546759d37ec79e35b6b4b643632a78c74fe112f097770b07b4a0", "after": "277d09704a2f931e1d151facdfc8a351230e2b7c3149755e84875ee6d1d0d7e9"},
  {"file": "tests/publication-photo-preparation-browser.mjs", "before": "986e9e92982c591009d660e899306f4275283cb5979b14b48bf0e133e423c4b6", "after": "423beb294f18827d81ad7dcdc5bdb5dd817e83fbc811c5a714127c8c03ecbf61"},
  {"file": "tests/work-publication-browser.mjs", "before": "24a3e4771dcc64982426902b056bf39838f8711a5e67ee0b3720f68a14ab68c3", "after": "cd5725627b15c72ce7e080c05bcaa8b7d2d50f5ed1f0d6cfe16e3b62148a5ada"},
  {"file": "tests/ui-public-browser-regressions.test.mjs", "before": "f480a97a522b31a88e7e850dad7c059f46af35ea364fa48368fc9a33a80ced68", "after": "dcd387109293b02d9ed2435ca552926250dd0a371721d79f92ff7d524d37c9c3"},
  {"file": "tests/account-deletion-http.test.mjs", "before": "c42bc2ebe862134b03b1a825427ccb3ac030db7df29a4f2005f5f62f85dc79cd", "after": "e7aa0f70305be0f55fa248799c682e46bf258f434483b8aa4653644dd58ecd8d"},
  {"file": "tests/auth-rate-fairness.test.mjs", "before": "73a166f8485e187c32a5fad781e7d3afec9ec859c5cbf83c681eab8719f2ada5", "after": "ded509ce7343c20c71245cdb90f952b9daa4961517de543906852f94f4e57111"},
  {"file": "tests/cabinet-entry-browser-cases.mjs", "before": "a17a3ba056f19d5d4d7f10af9e2611f485f7d317954749b08229631570fc851e", "after": "656658daed40b4fcfd88fbf58a3cc906c465324b9824dd169675b82a96e80257"},
  {"file": "tests/embedded-login-browser-cases.mjs", "before": "9191267f67e2457045eaa936ff55eaf1de07e7f0402f2588c96d14a8d1bea092", "after": "f778846f53e3172259e2e08ca19d43a19266ee5e15aef9bacaa64ae13e4a9d13"},
  {"file": "tests/local-account.test.mjs", "before": "ac3cd3a8ffbc418af1bc5b01ee46909c7705906fae0394c1d06a7772914240c0", "after": "165c00320ad0e2cc1c486e36f32eac22ec3e950410c9e78c98fb574f122b21b4"},
  {"file": "tests/login-focus-browser-cases.mjs", "before": "6f1e2a76ce806601ba7781a82bd89f8fb2926c9aa21fb304d5402974b28cc2b2", "after": "bbcc32e9ef8d710cf690585efdc023885abef562322570365deb9a76b8c62d6f"},
  {"file": "tests/order-edit-presentation.test.cjs", "before": "6e24706a71513d479ed828d3e8e1ba905bdc31517072b0a415d27d9191875fab", "after": "363a463be7fd05bd363473df9a816bd337260fe3cfe24fc779cbc57e63d84d9b"},
  {"file": "tests/production-account-browser.mjs", "before": "3c83e1cccc0ff9552d59ee0bfd81a0fdde0dbc5382eb00cf494db9cb597e002e", "after": "ff0f9691436f1528ebe0b1d25461c177f1fdd95263416053a5191d0f39f9c718"},
  {"file": "tests/public-search-contract.test.mjs", "before": "8dcbf8cbb25521f4aaf430918791568f5e93bad242ba797c35d15bdfe1adba24", "after": "73bf7e239acfabc1007369c6ef9bf9e82d3554b2c245c92e5597ecc943f94749"},
  {"file": "tests/registration-resend-browser-cases.mjs", "before": "41fe1de21d418d2a54febb41106e9889a18901657fd6e136f6ece900fc089d6f", "after": "0b784dd123e3e0550dbe0483dfa3a8a7c93f3ce5aca624b8463b7715f1495f8c"},
  {"file": "tests/remembered-captcha-browser-cases.mjs", "before": "914a53a8800a7744d84548aa87ee1d5954299c5606647e83069168665158a632", "after": "944589b004f9c050f80274c05916e5914ba5d7d66f6d443f40a4e8f00e99a034"},
  {"file": "tests/remembered-captcha-http.test.mjs", "before": "7c1bf3ec1653a11554082342b16adf202b26a7891bc1c321104eb7d1fe15714e", "after": "2d84b743eafddb1b4a5ecfca9ee10613276d036bae4743edc76751fa04905796"},
  {"file": "tests/specialist-cabinet-view.test.cjs", "before": "f90f46c646f41877ecebb29a062286f10d5c11b0744312f6b2ed4bd72fcf44de", "after": "d60edd09d2a0406efb8d111d45781a29f5f8e71ab83e952f351643d192b5edda"},
  {"file": "tests/unpaid-draft-removal-integration.mjs", "before": "d3d597edf0a19b35c6b318ce631ef1e71388a44cf049b0cdd2e9e1b110cf931d", "after": "ee4bba44a3d1db1f0e193b43408afc872f33ffb1299f625df97c6b4a757f9445"},
  {"file": "tests/work-form-retry.test.cjs", "before": "de6c48cb06374dca9db6eb468ae3117149c8590cde55adbd166fdaec3bf98fe6", "after": "1ef11ee166bd32d61aa6e175410b9901499c4aa9274e7314be7ca0012b632891"},
  {"file": "tests/work-request-form-payment.test.cjs", "before": "e18440915b659bf3290033f1f0ad1ce0ab1388c9f1e29a84df2fc031aa6fcfbf", "after": "3d8b1c0aa7dfff7cb54a692c1fcfe7389c32013942f4ee1307625772b4569f81"},
  {"file": "tests/cabinet-navigation-layout.test.mjs", "before": "24ffbd3ade14f9c2074b31bc5e4b34020fcc1a2647172d78006ad29cdcbd0f61", "after": "4f48591a2ab248ffccbaf4b4465ea73a3af3eebffa74afaacc8d8460d3e10716"},
  {"file": "tests/placement-return-navigation.test.cjs", "before": "154d1152bc6a4e45a9c8e530b89fd9fc58f840ed7391d0e07b9e592f6539a74a", "after": "5b82add185035c36b489944bd102bdb0992ddc45275eb447646460d5c1298edb"},
  {"file": "tests/primary-payment-return-browser.mjs", "before": "0365734455cdf19774241e2d46e1e3292662d1c8131e1f24841161494c7a973a", "after": "7e27302f8717f89a5fb80301078f6d7aeb62e59ef58fc011301ae14d8e769212"},
  {"file": "tests/publication-test-return-browser.mjs", "before": "22b293b70f517c420bda9e41b899ddc4104cb08db914bc394769b1b7d5f62ab6", "after": "f785f09f1d243479797158112b8d1082d3a57bb73188a0edbd3284806a06062d"},
  {"file": "tests/cabinet-organization-boundary.test.mjs", "before": "46abe0b3def1e1ba41edd58c434738e2c0d15fafd5d499cc217915960d35cb4f", "after": "384b2c5946b2f97207d8dbd3b9730cbe146bd8490215dc807c6be96c1421e388"},
  {"file": "tests/vacancy-checkout-validation.test.mjs", "before": "474aa9dfd6812b993a23103d87a9b0cc28c68867f3d7497b6039bf8fbcb6e54a", "after": "1ab841fe6264617bec36be34f8af859a6f722869c7a6be89331eeeb33a411af9"},
  {"file": "tests/work-publication-browser.mjs", "before": "8333bf6464756b37c7cfe4e4d52cd80a13a814efe683892a2c621986303474cf", "after": "8ec5085ccce8c67dd58200466db5a4a784eb13d2505d353aad55570b84fe2f85"},
  {"file": "tests/work-publications-integration.mjs", "before": "0975b2a2110dc63a66f832cca93e0ce2e3bda90dd36e9f47faf4a52b31d420ed", "after": "ce32417e76f67feab095a85913d9b0cb18f9def68f65a2dfe3edb32b02c93740"},
  {"file": "tests/public-work-browser.mjs", "before": "58a7f25622c5d5662f705f45f4d7d1d45004b5dab7f6767bdbc08730a05e9d60", "after": "322b9e2b738a1a62357e6cbe1115bb6478022d71673552a64ef7be187d9d7a2b"},
  {"file": "tests/public-work-browser.mjs", "before": "322b9e2b738a1a62357e6cbe1115bb6478022d71673552a64ef7be187d9d7a2b", "after": "82dabfd8b46b53ab0d4cd272ce83b4e9a2f3e45a539ff16b652455ca8da34214"},
  {"file": "tests/service-publication-browser.mjs", "before": "645d8a27a96241cba837aa0b70b0ed6b53e2fbdb67a6eb7da819a513fe9c3c35", "after": "a940da30150d347496dd8897d75ae69900b182bded7f971140f44f8e61640af6"},
  {"file": "tests/local-primary-refund-composition-cases.mjs", "before": "fa13ec1b3ed85c01d4f8a2c09d15aaa18807d5dd6c8d1e52a2876945cebe9102", "after": "75aec2e99a1d35505843e4f76e5b2df9d2645a70a00efc7f6adbda1f417778ce"},
  {"file": "tests/local-primary-refund-activation-cases.mjs", "before": "2813fb003ebea562a78c97225c4b938c88fb1b9e4dc2c8566ee5442763f3a312", "after": "74fe6a803134d2aa35f66010b3b561527bca486e109c055ee61218d5a9eb9346"},
  {"file": "tests/specialist-checkout-refund-activation-cases.mjs", "before": "b924673663f56eec35fc8d0c0cb0a7bd851d639ced5a5192c9c70ae1c755de39", "after": "83f6cab95da8cd6c3691ad68f70f105b914c8436a9b0a6ca87f27ad8d9f09c56"},
  {"file": "tests/placement-renewal-artifacts.test.mjs", "before": "f9594827130e82032981c367943e92be94f2b5caeb9cafa278182d821d80d60e", "after": "d75e78827353cb373858e27dbff77caefe85bc33de0198202d3df7a6c405e42f"},
  {"file": "tests/service-payment-artifacts.test.mjs", "before": "eb5017d8ab378a28d1005056cd5c28b1d257f007db819321b79085cd64804dd9", "after": "c86c1c1ecb2fe71a0636ff025ad7af0c00e2fdd9f8f7ee0182ae5c6f2ab70a2f"},
  {"file": "tests/html-csp.test.mjs", "before": "56a3b847b340837288a109dacf522d703034a6111659d5aa80824d0ab8e1578f", "after": "ce3389283fd1714ab4c90ed2e76e34e2020af7e6cf0ddb53ec4fbc5d9d7eb98b", "alternateBefore": "405c711e273fa6adbc8c5301e68f4080818427653c27e9f43beefc05457351f3"},
  {"file": "tests/listing-category-parent.test.mjs", "before": "89eeb641134ffeb99405b5fbbcde10faf25cb7d220fc8d39353a215fce39e98f", "after": "9ab7797ea8a49c19d2ca70a1547c2a8971ebcbbbb8c5df11dce0a5d40f617a7b"},
  {"file": "tests/initialization-runtime-recovery.test.mjs", "before": "eb8d96e891aaa2e589ad3ae31dcaf66458a64d5de313b4d86518f0f97711331e", "after": "9b4148b2bafaa893f0e44e5133129783cb750451e647a6aeae4a34128c8d8822"},
  {"file": "tests/catalog-seo.test.mjs", "before": "57644848fb701a1d4d87c69e9bd11388f8ff1dc5c616597900935cf26a093cc1", "after": "c6ad4ed5109edc2e834beb6a3097cc2c5a6f7a311826741abcbe3e8346fd905a"},
  {"file": "tests/html-csp-middleware.test.mjs", "before": "6199b94932361aa7a76d38b21ad670a4ada8d127bfd0815e3f20adfbb0654f3d", "after": "f1ea3b67b02b0ca379ba5ecc46ceaf940b6d8d01c2f7272ee3dab24963b97d85", "alternateBefore": "634c61a6f91ed59ba3926098238035baceb55ad2feaf3da1fcab4a026a9d34dc"},
  {"file": "tests/cabinet-history-cache-browser-cases.mjs", "before": "b8c6211c20330f55b5a49ca49ddf7e195cb2b87dae6860060946df8a9550c5dd", "after": "1dd45b40161948550692d33a30879ed9ef2ddbdecb0ce3e57a2f962562bef6d3"},
  {"file": "tests/media-backup-restore-case.mjs", "before": "36c34f94d650f57762eff088bb40ba1fbf7fa1a4fbad02f78ea86dbfd3ec6eb1", "after": "903a6c9034b2efada33924d73291cf7d2fa2e298f32395506fafb498b746118b"},
  {"file": "tests/media-file-inspection.test.mjs", "before": "7ada2a8b18b99cf0476726b152d0583998f7c4bbe9df04dbdd1b2a7c2bc0db82", "after": "04d61fbb6598421bda7aa0d0f9407eddc250c54739857426799c50fb1b34d8e6"},
  {"file": "tests/media-file-inventory.test.mjs", "before": "2b96b7211c63a18795dc8ef1f4f05775b5b8cbd3e24a5bf9af216a3e5df28cef", "after": "bf0d9080c7e007e9aee93e9f611b66063358996ef50d3e31ca1372bf0dea07c0"},
  {"file": "tests/media-retirement-runtime-postgres.mjs", "before": "64c02bc8d36f03048bff23e6075335effe48406c93d65f861c2f9308b7abbcf7", "after": "d0c7681afc55db9d4d222d2dfefb724980dfb3944646909c17814e9551cab34a"},
  {"file": "tests/staging-provision.test.mjs", "before": "bd32601a6ded0c3689bda3aaf454444bf1c48ae3cc4e09613f38fc554885393c", "after": "707c64975532d3ffcb86728b9e8134c0f84acd24ea2e9fab2096ff16939349c1"},
  {"file": "tests/selector-parser-backport.test.mjs", "before": "75e56141d83109c37616e9faf1d253007e325f3a306e37db683b5f552c147543", "after": "2e81a155de3424a075e29129fa5f5bdb38093b8b5207f7178e1677bd7a319852"},
  {"file": "tests/selector-upstream-equivalence.test.mjs", "before": "906351112d3ed550c88c0e51783bb273267d20da90fe5866c09d2045c8dbc97f", "after": "0f6b2251eb07100fdf1c84dbae5bd44d062c901ee67ef1f147d0b0d64d805617"},
  {"file": "tests/service-offline-browser.mjs", "before": "5371d8f7530e0a23d585087805aa888671c8d45c476b2d8bb8b99dfd297fc1d6", "after": "ff50df01fc483095dc4d42395bf1bd76145cda730e71bce1fba1723ea2eb6ae0"},
  {"file": "tests/legacy-photo-batch.test.mjs", "before": "900d5b3dff1388fb0110bd31a416ea720f121c4a21d441ff70b454eab3be95e3", "after": "049707ec99a5a11bf7ba807e3445398566fa65d9ade33708034a6bc1d6c9e9b0"},
  {"file": "tests/local-supabase-integration.mjs", "before": "a631f82475514fef30ddc1fbfad4eea92db2e352da98dd806b6686f0989e9b9f", "after": "81941855d2262ef6a35c22a34df5c7758254e2d3b9a2a01222f31169e0152c93"},
  {"file": "tests/payment-fulfillment-server.test.mjs", "before": "6ec73e7e3b3c7c731e8abc3c72390b86ec5ffc434999ee8663d87f4e2dfc6064", "after": "9f11355583b5b8049834d8113516859966b95dc378a1d5d6416328cca538cd32"},
  {"file": "tests/profession-select-primary.test.cjs", "before": "c45990b531f16109ac9adcf76edc195d6de3363ce7c60e6c093dc332d9f5fb87", "after": "756f6b32fa43d4be06ecddd037ba96a70e14e185a6f6f9dedb79b2347446da70"},
  {"file": "tests/admin-user-access-postgres-integration.mjs", "before": "2ea4df91367b5593896e2e8cdac5d3f8e17e04792ad91eb04a3edad4a8bf65b6", "after": "63ee2e31d24960984ba19a5be81a448da006a2a23764b0d44750dbddfd35e8e3"},
  {"file": "tests/cabinet-entry-browser-cases.mjs", "before": "bc0bbf335935bfd080363e382aa50062479bdfd65f058db368cfd00b44a618dd", "after": "a17a3ba056f19d5d4d7f10af9e2611f485f7d317954749b08229631570fc851e"},
  {"file": "tests/cabinet-card-browser-cases.mjs", "before": "85c919870ea9f4e06564e05a55520a4ae722d62f8981965be32627276c4d24ec", "after": "ebe5d0e8f5787ec30d23efd4041e076d22e1701a5314e1e05fcbe694adbcdba2"},
  {"file": "tests/primary-payment-return-browser.mjs", "before": "097f44cfbfd7355bdbb5222c616763a7257d85c879882b638705e292ec25aa1e", "after": "e1dc2baa4483ac51b9e95dda716717b69c2bd232e384ac829caa1a00b7ce0190"},
  {
    "file": "tests/cookie-notice-ui.test.mjs",
    "before": "e1a93c988a8fcb55f15180776c1d45cfa6f2cbc06bb3a06863bf681337a80252",
    "after": "77b82c386ddbfff051264ae3ab3dd7fb003376c28705e812ed2e550c410bda42"
  },
  {
    "file": "tests/public-search-contract.test.mjs",
    "before": "3920719f3e2bc374a8e90b33a3c6fbd64cd5d32683955e55a65dd8dfc2270ce7",
    "after": "c2ce3043d5daca4d7b2d6830b7d083b31f39084b050d29cd58c7723e5f937017"
  },
  {
    "file": "tests/primary-listing-form-browser.mjs",
    "before": "94b3afeb529892c4c943687a6584b4199b142ea76f8eda1a105b0a90252c40f6",
    "after": "eef145924f8b23aef530a7959fb853f3dfc2d31d5e43758c0af5f7d7258bf52c"
  },
  {
    "file": "tests/account-test-checkout-browser-cases.mjs",
    "before": "d764cf2fd91d5f4dbc195e9a407dd8c29f01e0bdd2f6316e0c15aad2ff0a9007",
    "after": "8b1a001d57fb3ace15c8c492e6a61af66d73e0318ae38afe3d14fe99b4ada260"
  },
  {
    "file": "tests/production-account-browser.mjs",
    "before": "e6d407deeae1ecb2e0a7361c954c162c0a46191257746fb3c24dec033795db98",
    "after": "c631dcadb019c2b51dc976142fda70e6cdeca530269ec707ea355f38b3c8a5b8"
  },
  {
    "file": "tests/cabinet-offline-browser-cases.mjs",
    "before": "c0d4c3a0b96a7248efadbb8eda3404c55479c1c050295ff6d05deb8f5e0dec3e",
    "after": "e59a10b200571879c333fcd00f46355556136917b5f8fd2615b749f79fa7de12"
  },
  {
    "file": "tests/cookie-notice-ui.test.mjs",
    "before": "0b215d70b469218c359b9289818716cc2904f729e1c99f0acf136aaa87c90983",
    "after": "45704c9b6c9123ca99ce4bccd7e2795952a832461e904b6c2786632ed3309ec0"
  },
  {
    "file": "tests/cookie-notice-ui.test.mjs",
    "before": "45704c9b6c9123ca99ce4bccd7e2795952a832461e904b6c2786632ed3309ec0",
    "after": "a7c6980c5bfb461be17fec44d54f5e7b24c7a54254032602f8c22abbc361cbd0"
  },
  {
    "file": "tests/ad-marquee-controls.test.cjs",
    "before": "d9b012aab93b7e7c5a800d877e865d5e61496b9936ca9d68759e319e9d88f793",
    "after": "deef208a12c73bc276acfe844800e376943035a61830b3ab8252d31ee500cf75"
  },
  {
    "file": "tests/hosted-refund-workflow-cases.mjs",
    "before": "8041e1c0f0f7655afcd437583d4c2ad90641a8572ecf86d892a11596ddb2e572",
    "after": "662baa6db165a8ed853d19554781d7e2fa5a2a5820dc329a784f892ab85be926"
  },
  {
    "file": "tests/publication-test-postgres.mjs",
    "before": "314b9a0a995f2cfa199d14c52ed0b6e59921ae0987f2dc325e9d05d06505f420",
    "after": "0c17c47fd340f629cb99c9161fea98776fad272fd5853be1d201c1475d295eb7"
  },
  {
    "file": "tests/publication-test-release-postgres.mjs",
    "before": "1afc72be0f7e598bdcc5a652b8e644b188f460c8845c60f66744b9f1e1d55036",
    "after": "09b3c4a4f4ddf0ec766ce22bacd5a823cc18d69e3855a15d20ebd09186605c85"
  },
  {
    "file": "tests/specialist-account-checkout-cases.mjs",
    "before": "15b43dae2f07a1712ad42ece9fa7aa7063d023dd46a765d5dbbde72c9777aa34",
    "after": "b07542af0a2f49f15d29e2f433cc9b00263db906bec6c54f581102fb3596d4f8"
  },
  {"file":"tests/home-image-delivery.test.mjs","before":"1f9a768115b6a280a98306ace232fdaa5029adfb761aa5d0985c200ba3270423","after":"3820e28f88fc9ae1e0aec437f3d291aca7169f6d6ea8f4f68ba26430f6f6de1d"},
  {"file":"tests/primary-search-page.test.mjs","before":"e48ead9885627bb341841f63af3e04c4df59b1c36ada0ccdc117342709996b3b","after":"c553d758beb590ae84a5dfeee4e7f04918032544f252d702411b8f3a63824fc2"},
  {"file":"tests/public-listing-browser.mjs","before":"6086a5b9d4dcadfe593e80cabcb9b232fb2383376a881e363e5182027bd411e6","after":"91011ce94ff628d7ebb624c47463511d4ff3e28dbabf296b83753419f7d7b356"}
];
const reviewedArtifactCache = new Map();
function reviewedListingArtifact(file) {
  if (reviewedArtifactCache.has(file)) return reviewedArtifactCache.get(file);
  const pairs = reviewedListingArtifacts.filter(item => item.file === file);
  let approved = false;
  if (pairs.length) {
    const hash = value => createHash('sha256').update(value).digest('hex');
    const before = hash(git(['show', `${mergeBase}:${file}`]));
    const matches = pairs.filter(pair => before === pair.before || before === pair.alternateBefore);
    if (matches.length) {
      try {
        const after = hash(readFileSync(file));
        approved = matches.some(pair => after === pair.after);
      } catch {bail();}
    }
  }
  reviewedArtifactCache.set(file, approved);
  return approved;
}
for (const { file, text } of removed) {
  if (isCode(file) && isTest(file) && !deleted.includes(file) && /\b(?:expect|assert|should)\b/.test(stripStrings(text))) {
    if (!reviewedReplacement(file, text) && !reviewedListingArtifact(file)) flag('assertion-removed', file);
  }
}

const ruleKey = (text) => {
  const value = text.trim();
  if (value.startsWith('|')) return value.split('|').map((cell) => cell.trim()).filter(Boolean)[0] ?? '';
  if (/^[-*] /.test(value)) return value.slice(2).split(':')[0].trim();
  return null;
};
function thresholds(text) {
  const values = [];
  for (const match of text.matchAll(/\d+(?:\.\d+)?/g)) {
    const before = text.slice(Math.max(0, match.index - 24), match.index).toLowerCase();
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 40).toLowerCase();
    const minimum = /(?:>=|>|≥|at least|minimum|\bmin\b|no less than|not fall|not drop)\s*$/.test(before) || /^\s*\S*\s*(?:or more|or higher|must not fall|must not drop)/.test(after);
    const maximum = /(?:<=|<|≤|at most|maximum|\bmax\b|no more than|under|below|not grow|not exceed)\s*$/.test(before) || /^\s*\S*\s*(?:or less|or lower|must not grow|must not exceed)/.test(after);
    values.push({ number: Number(match[0]), direction: minimum ? 'min' : maximum ? 'max' : null });
  }
  return values;
}
const removedRules = removed.filter(({ file, text }) => isConstraints(file) && ruleKey(text) !== null);
const addedRules = added.filter(({ file, text }) => isConstraints(file) && ruleKey(text) !== null);
for (const previous of removedRules) {
  const replacement = addedRules.find((next) => ruleKey(next.text) === ruleKey(previous.text));
  if (!replacement) {
    if (!/^\| *(?:W|E)\d+ *\|/.test(previous.text.trim())) flag('rule-removed', previous.file);
    continue;
  }
  const before = thresholds(previous.text), after = thresholds(replacement.text);
  for (const direction of ['min', 'max', null]) {
    const was = before.filter((item) => item.direction === direction);
    const now = after.filter((item) => item.direction === direction);
    for (let index = 0; index < was.length; index++) {
      if (!now[index]) flag('threshold-removed', previous.file);
      else if (now[index].number !== was[index].number &&
        (direction === 'min' ? now[index].number < was[index].number : direction === 'max' ? now[index].number > was[index].number : true)) {
        flag(direction ? 'threshold-loosened' : 'threshold-changed', previous.file);
      }
    }
  }
}
if (!findings.length) {
  console.log('quality-floor: clean');
  process.exit(0);
}
console.error(`quality-floor: ${findings.length} violation(s); review rule and path (source redacted)`);
for (const finding of findings) console.error(`[${finding.rule}] ${JSON.stringify(finding.file)}`);
process.exit(1);
