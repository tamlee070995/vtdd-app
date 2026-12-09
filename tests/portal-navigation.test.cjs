const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
function load(file) {
  const absolute = path.resolve(__dirname, '..', file);
  const m = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'module', 'exports', code)(name => name.startsWith('.') ? load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(absolute), name + '.ts'))) : require(name), m, m.exports);
  return m.exports;
}
const nav = load('lib/admin-navigation.ts');
const portal = load('lib/portal-navigation.ts');
const search = load('lib/tradein-search.ts');

test('MOD sees only granted groups, including standalone action grants', () => {
  assert.deepEqual(nav.visibleAdminScreens('mod', [], []), []);
  assert.deepEqual(nav.visibleAdminScreens('mod', ['demo', 'may-cu'], []), ['may-cu', 'demo']);
  assert.deepEqual(nav.visibleAdminScreens('mod', [], ['reload-data']), ['tcdm']);
  assert.deepEqual(nav.visibleAdminScreens('mod', [], ['staff-security']), ['people']);
  assert.deepEqual(nav.visibleAdminScreens('mod', [], ['imei-create']), ['imei']);
  assert.deepEqual(nav.visibleAdminScreens('mod', ['imei'], []), ['imei']);
  assert.deepEqual(nav.visibleAdminScreens('mod', [], ['tools-checkin']), []);
  assert.deepEqual(nav.visibleAdminScreens('mod', [], ['dashboard-view']), []);
  assert.deepEqual(nav.visibleAdminScreens('mod',['people','pmh'],['pmh-review']),['pmh']);
  assert.deepEqual(nav.visibleAdminScreens('mod',['pmh'],[]),[]);
  assert.ok(!nav.visibleAdminScreens('mod', ['tools'], []).includes('system'));
});
test('ADMIN retains all functions under non-overlapping groups', () => {
  assert.deepEqual(nav.ADMIN_SECTIONS.map(section => section.label), ['Vận hành', 'Dữ liệu & giá', 'Nội dung trang', 'Tài khoản & quyền']);
  assert.deepEqual(nav.ADMIN_SECTIONS[0].screens, ['pmh', 'imei', 'checkin']);
  const screens = nav.visibleAdminScreens('admin', [], []);
  assert.equal(screens.length, new Set(screens).size);
  for (const expected of ['tcdm', 'quy-trinh-thu-cu', 'may-moi', 'may-cu', 'demo', 'people', 'imei', 'pmh', 'checkin']) assert.ok(screens.includes(expected));
  assert.equal(nav.visibleAdminScreens('mod',['tools'],['tools-checkin']).includes('checkin'),false);
});

test('workspace links can open permitted subtabs and fall back for restricted or invalid destinations', () => {
  const reviewer = nav.visibleAdminScreens('mod', [], ['pmh-review']);
  const manager = nav.visibleAdminScreens('admin', [], []);
  assert.deepEqual(nav.adminLocation('pmh', 'settings', reviewer, false), { screen: 'pmh', view: 'pending' });
  assert.deepEqual(nav.adminLocation('pmh', 'audit', reviewer, false), { screen: 'pmh', view: 'audit' });
  assert.deepEqual(nav.adminLocation('people', null, reviewer, false), { screen: 'overview' });
  assert.deepEqual(nav.adminLocation('checkin', 'desk', reviewer, false), { screen: 'overview' });
  assert.deepEqual(nav.adminLocation('pmh', 'settings', manager, true), { screen: 'pmh', view: 'settings' });
  assert.deepEqual(nav.adminLocation('checkin', 'data', manager, true), { screen: 'checkin', view: 'data' });
  assert.deepEqual(nav.adminLocation('checkin', 'unknown', manager, true), { screen: 'checkin', view: 'desk' });
  assert.deepEqual(nav.adminLocation('checkin', 'accounts', manager, true), { screen: 'checkin', view: 'desk' });
  assert.deepEqual(nav.adminLocation('checkin', 'desk', manager.filter(screen => screen !== 'checkin'), true), { screen: 'overview' });
  assert.equal(nav.adminHref('pmh', 'settings'), '/admin?module=pmh&view=settings');
  assert.equal(nav.adminHref('overview'), '/admin');
  assert.equal(nav.matchesAdminSearch('dong bo gia', 'Bảng giá · Đồng bộ từ nguồn được kết nối'), true);
  assert.equal(nav.matchesAdminSearch('khoa hang PMH', 'Khoá hãng · Sổ IMEI / SN'), false);
});

test('PMH belongs to the trade-in group while Check-in stays a disabled support card', () => {
  const directory = portal.SUPPORT_TOOLS_PATH;
  const pmh = portal.PMH_TOOL.href;
  assert.equal(directory, '/cong-cu-ho-tro');
  assert.equal(pmh, '/thu-cu-doi-moi/pmh');
  assert.equal(portal.portalGroupForPath(directory + '/pmh'), portal.TRADEIN_GROUP_ID);
  assert.equal(portal.portalGroupForPath(directory), portal.SUPPORT_TOOLS_GROUP.id);
  assert.equal(portal.portalGroupForPath(pmh), portal.TRADEIN_GROUP_ID);
  const pending = portal.supportToolsGroup(true).items.find(item => item.title === 'Check-in');
  assert.equal(pending.href, undefined);
  assert.equal(pending.status, 'Chức năng đang phát triển');
  assert.equal(portal.supportToolsGroup(true,true).items.find(item=>item.title==='Check-in').href,directory+'/check-in');
  assert.equal(portal.supportToolsGroup(true).items[0].href, directory + '/tinh-lech-phi-thu-cu');
  assert.equal(portal.supportToolsGroup(false).items[0].external, true);
});

test('IMEI brand-lock child is optional and removed when its parent is absent or revoked', () => {
  assert.deepEqual(nav.effectiveAdminAccessTokens(['imei','action:imei-brand-lock']),['imei']);
  const tokens=['imei','action:imei-manage-all','action:imei-brand-lock'];
  assert.deepEqual(nav.effectiveAdminAccessTokens(tokens),tokens);
  assert.deepEqual(nav.removeAdminActionToken(tokens,'imei-manage-all'),['imei']);
  assert.deepEqual(nav.removeAdminActionToken(tokens,'imei-brand-lock'),['imei','action:imei-manage-all']);
});

test('stale people module with IMEI actions does not reveal personnel or reactivate broad rights on removal', () => {
  for(const action of ['imei-create','imei-cancel-own','imei-manage-all','imei-report']) {
    assert.deepEqual(nav.visibleAdminScreens('mod',['imei','people'],[action]), ['imei']);
    assert.deepEqual(nav.effectiveAdminAccessTokens(['imei','people','action:'+action]), ['imei','action:'+action]);
  }
  assert.deepEqual(nav.visibleAdminScreens('mod',['people'],[]), ['people']);
  assert.deepEqual(nav.visibleAdminScreens('mod',['people','imei'],['staff-manage','imei-report']), ['people','imei']);
  assert.deepEqual(nav.removeAdminActionToken(['people','action:staff-security'],'staff-security'), []);
  assert.deepEqual(nav.removeAdminActionToken(['people','imei','action:staff-manage','action:imei-report'],'staff-manage'), ['imei','action:imei-report']);
});
test('suggestions match separated tokens and accents without mixing storage or Plus variants', () => {
  const products = [
    { brand: 'Apple', model: 'IPHONE 15 PLUS_128G', storage: '128GB' },
    { brand: 'Apple', model: 'IPHONE 15_256G', storage: '256GB' },
    { brand: 'Apple', model: 'IPHONE 15_128G', storage: '128GB' },
    { brand: 'Điện thoại khác', model: 'Model A60', storage: '128GB' },
  ];
  assert.equal(search.suggestTradeinProducts(products, 'iphone 15 256').products[0].storage, '256GB');
  assert.equal(search.suggestTradeinProducts(products, '15 plus').total, 1);
  assert.equal(search.suggestTradeinProducts(products, 'dien thoai a60').total, 1);
  assert.equal(search.suggestTradeinProducts(products, 'nonsense').total, 0);
  assert.equal(search.suggestTradeinProducts(products, '').total, 0);
  assert.equal(search.suggestTradeinProducts(products, 'IPHONE 15_128G').products[0].model, 'IPHONE 15_128G');
});
test('large suggestion lists are capped while preserving the full match count and source data', () => {
  const products = Array.from({ length: 100 }, (_, index) => ({ brand: 'Apple', model: `iPhone ${index}` }));
  const before = JSON.stringify(products);
  const result = search.suggestTradeinProducts(products, 'iphone');
  assert.equal(result.total, 100); assert.equal(result.products.length, 12);
  assert.equal(JSON.stringify(products), before);
});
test('plain model names rank before longer variants with the same prefix', () => {
  const products = [
    { brand: 'Apple', model: 'IPHONE 13 MINI_128G', storage: '128GB' },
    { brand: 'Apple', model: 'IPHONE 13 PRO MAX_128G', storage: '128GB' },
    { brand: 'Apple', model: 'IPHONE 13_256G', storage: '256GB' },
    { brand: 'Apple', model: 'IPHONE 13_128G', storage: '128GB' },
  ];
  const names = search.suggestTradeinProducts(products, 'iphone 13').products.map(item => item.model);
  assert.deepEqual(names.slice(0, 2), ['IPHONE 13_128G', 'IPHONE 13_256G']);
});
