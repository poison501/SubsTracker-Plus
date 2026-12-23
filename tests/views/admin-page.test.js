// @ts-check
import { describe, expect, it } from 'vitest';
import adminPage from '../../src/views/adminPage.html';

// 直接运行表单的日期函数，验证预览值而不依赖浏览器本地时区。
const calendar = adminPage.slice(adminPage.indexOf('    function normalizeDateString('),
  adminPage.indexOf('    function validateForm('));
const { nextFixedRenewal, nextPeriodicRenewal, normalizePeriod, formatDateInputInTimezone } = new Function(
  calendar + '\nreturn { nextFixedRenewal, nextPeriodicRenewal, normalizePeriod, formatDateInputInTimezone };'
)();

describe('下一个续订日', () => {
  it('自定义周数换算为天数，月和年维持原单位', () => {
    expect(normalizePeriod('2', 'week')).toEqual({ periodValue: 14, periodUnit: 'day' });
    expect(normalizePeriod('3', 'month')).toEqual({ periodValue: 3, periodUnit: 'month' });
    expect(normalizePeriod('1', 'year')).toEqual({ periodValue: 1, periodUnit: 'year' });
  });

  it('固定天数按开始日期推算，跨二月和跨年时与固定月日区分', () => {
    const { periodValue, periodUnit } = normalizePeriod('31', 'day');
    const next = today => nextPeriodicRenewal(today, '2026-01-03', periodValue, periodUnit);
    expect(next('2026-02-03')).toBe('2026-03-06');
    expect(next('2026-12-23')).toBe('2027-01-10');
    expect(nextPeriodicRenewal('2026-02-03', '2026-02-03', 30, 'day')).toBe('2026-03-05');
  });

  it.each([
    ['2026-12-22', '2017-01-01', 30, '2026-12-30'],
    ['2026-12-22', '', 2, '2027-01-02'],
    ['2026-12-22', '2026-12-22', 22, '2027-01-22'],
    ['2026-12-22', '2027-01-15', 2, '2027-02-02'],
    ['2027-02-10', '2017-05-09', 30, '2027-02-28'],
    ['2027-02-28', '2027-01-30', 30, '2027-03-30'],
    ['2028-02-28', '', 31, '2028-02-29'],
    ['2028-02-29', '', 31, '2028-03-31'],
    ['2027-04-29', '', 31, '2027-04-30']
  ])('今天 %s，开始日期 %s，固定 %i 日，得到 %s', (today, start, day, expected) => {
    expect(nextFixedRenewal(today, start, 1, day)).toBe(expected);
  });

  it('按系统时区的日期判断固定日是否已过', () => {
    const now = '2026-12-31T16:01:00Z';
    expect(nextFixedRenewal(formatDateInputInTimezone(now, 'Asia/Shanghai'), '', 1, 1)).toBe('2027-02-01');
    expect(nextFixedRenewal(formatDateInputInTimezone(now, 'America/Los_Angeles'), '', 1, 1)).toBe('2027-01-01');
  });

  it('每隔数月续订时从原始月份计算，保留季度和半年的间隔', () => {
    expect(nextFixedRenewal('2027-02-28', '2019-01-10', 3, 30)).toBe('2027-04-30');
    expect(nextFixedRenewal('2027-04-12', '2019-01-10', 3, 30)).toBe('2027-04-30');
    expect(nextFixedRenewal('2027-04-30', '2019-01-10', 3, 30)).toBe('2027-07-30');
    expect(nextFixedRenewal('2027-12-31', '2019-10-10', 6, 30)).toBe('2028-04-30');
  });

  it('非固定日的循环订阅也可从多年前开始，跳过已经结束的周期', () => {
    expect(nextPeriodicRenewal('2026-12-22', '2019-08-07', 1, 'month')).toBe('2027-01-07');
    expect(nextPeriodicRenewal('2026-12-22', '2019-12-25', 1, 'year')).toBe('2026-12-25');
    expect(nextPeriodicRenewal('2026-12-22', '2019-01-01', 1, 'day')).toBe('2026-12-23');
    expect(nextPeriodicRenewal('2026-12-22', '2026-12-23', 7, 'day')).toBe('2026-12-30');
  });

  it('按日跨年、月末跨闰年时按目标月天数计算', () => {
    expect(nextPeriodicRenewal('2026-12-31', '2019-08-07', 1, 'day')).toBe('2027-01-01');
    expect(nextPeriodicRenewal('2028-02-01', '2028-01-31', 1, 'month', true)).toBe('2028-02-29');
  });
});

describe('订阅类型和分类标签筛选', () => {
  const separator = adminPage.slice(adminPage.indexOf('    const categorySeparator'), adminPage.indexOf('    const categoryFilter ='));
  const categoryFunctions = adminPage.slice(adminPage.indexOf('    function normalizeCategoryTokens('),
    adminPage.indexOf('    function selectedType('));
  const { toggleCategory, filterOptions, filterByTypeAndTags, categoryPresets } = new Function(
    separator + categoryFunctions + '\nreturn { toggleCategory, filterOptions, filterByTypeAndTags, categoryPresets };'
  )();

  it('预设支持叠加和取消，补全逗号后的标签不会覆盖前面的标签', () => {
    expect(categoryPresets).toEqual(['自动', '手动']);
    expect(toggleCategory('工作', '自动', '')).toBe('工作, 自动');
    expect(toggleCategory('工作，手', '手动', '手')).toBe('工作, 手动');
    expect(toggleCategory('工作, 手动', '工作', '')).toBe('手动');
    expect(toggleCategory('工作, 工', '工作', '工')).toBe('工作');
  });

  const records = [
    { customType: 'AI', category: '自动, 工作, 自动, Pro, PRO' },
    { customType: ' ai ', category: '手动，工作' },
    { customType: 'AI 助手', category: '自动/个人' },
    { customType: '健身/运动', category: '手动, 个人' },
    { customType: ' ', category: '' }
  ];

  it('搜索栏用订阅类型替换模式，保留表单的模式设置', () => {
    expect(adminPage).not.toContain('modeFilter');
    expect(adminPage).not.toContain('全部模式');
    expect(adminPage).toContain('id="typeFilter"');
    expect(adminPage).toContain('id="subscriptionMode"');
  });

  it('完整保留自定义类型，按名称合并大小写，旧记录归入其他', () => {
    const { types, tags } = filterOptions(records);
    expect(new Set(types)).toEqual(new Set(['', 'AI', 'AI 助手', '健身/运动', '其他']));
    expect(tags.slice(0, 2)).toEqual(['自动', '手动']);
    expect(tags.filter(tag => tag.toLowerCase() === 'pro')).toEqual(['Pro']);
    expect(filterByTypeAndTags(records, '其他', [], false).rows).toEqual([records[4]]);
    expect(filterOptions([])).toEqual({ types: [''], tags: ['自动', '手动'] });
  });

  it('按订阅计数，同一订阅的重复标签和大小写变体不重复累计', () => {
    const { rows, types, tags } = filterByTypeAndTags(records, '', [], false);
    expect(rows).toHaveLength(5);
    expect(types.get('')).toBe(5);
    expect(types.get('ai')).toBe(2);
    expect(tags.get('自动')).toBe(2);
    expect(tags.get('pro')).toBe(1);
    expect(tags.get('工作')).toBe(2);
  });

  it('类型计数跟随所选标签，标签计数跟随类型，保留同组的其他可选项', () => {
    const result = filterByTypeAndTags(records, 'AI', ['自动'], false);
    expect(result.rows).toEqual([records[0]]);
    expect(result.types.get('')).toBe(2);
    expect(result.types.get('ai 助手')).toBe(1);
    expect(result.tags.get('手动')).toBe(1);
    expect(result.tags.get('工作')).toBe(2);
    const all = filterByTypeAndTags(records, '健身/运动', ['自动', '工作'], true);
    expect(all.rows).toEqual([]);
    expect(all.types.get('')).toBe(1);
    expect(all.tags.get('个人')).toBe(1);
  });

  it('分类值支持单选、多选任一和同时满足，按完整标签匹配并兼容旧分隔符', () => {
    const matchesCategories = (category, selected, all) =>
      filterByTypeAndTags([{ category }], '', selected, all).rows.length > 0;
    expect(matchesCategories('自动, 工作', [], false)).toBe(true);
    expect(matchesCategories('非自动, 工作', ['自动'], false)).toBe(false);
    expect(matchesCategories('自动, 工作', ['工作'], false)).toBe(true);
    expect(matchesCategories('自动，工作', ['手动', '工作'], false)).toBe(true);
    expect(matchesCategories('自动，工作', ['手动', '工作'], true)).toBe(false);
    expect(matchesCategories('手动/工作 AI', ['手动', '工作', 'ai'], true)).toBe(true);
    expect(matchesCategories('', ['自动'], true)).toBe(false);
  });
});

describe('admin page subscription list', () => {
  const renderLogo = new Function('Platforms',
    adminPage.slice(adminPage.indexOf('    function escapeHtml('), adminPage.indexOf('    function safeSetStorage(')) +
    '\nreturn subscriptionLogo;')({ logo: () => '<span>图标</span>' });

  it('仅图标在新标签页打开网址，名称及查询参数正确转义', () => {
    const html = renderLogo({ name:'A "B" & C', websiteUrl:'https://example.com/pay?a=1&b=2#plans' });
    expect(html).toContain('href="https://example.com/pay?a=1&amp;b=2#plans"');
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('A &quot;B&quot; &amp; C');
    expect(html).toContain('><span>图标</span></a>');
  });

  it('缺少网址或旧备份中有非法网址时只显示原图标', () => {
    for (const websiteUrl of [undefined, null, '', 'broken', 'data:text/plain,a', 'javascript:alert(1)', 'https://a:b@example.com']) {
      expect(renderLogo({ name:'A', websiteUrl })).toBe('<span>图标</span>');
    }
  });

  it('日历实例不能与浏览器根据元素 id 生成的全局变量重名', () => {
    expect(adminPage).not.toMatch(/window\.(startDatePicker|expiryDatePicker)\b/);
  });

  it('日历格只显示当天数字，手动改日期会重新对齐固定日', () => {
    expect(adminPage).toContain('dayElement.textContent = String(date.getDate())');
    expect(adminPage).toContain("renewalInput.addEventListener('change', alignFixedDay)");
  });
});
