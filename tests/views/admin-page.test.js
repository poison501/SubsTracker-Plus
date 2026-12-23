// @ts-check
import { describe, expect, it } from 'vitest';
import adminPage from '../../src/views/adminPage.html';

// 直接运行表单的日期函数，验证预览值而不依赖浏览器本地时区。
const calendar = adminPage.slice(adminPage.indexOf('    function normalizeDateString('),
  adminPage.indexOf('    function validateForm('));
const lunar = adminPage.slice(adminPage.indexOf('    const lunarCalendar ='), adminPage.indexOf('const lunarBiz ='));
const { nextFixedRenewal, nextSolarRenewal, nextLunarRenewal, formatDateInputInTimezone } = new Function(
  lunar + calendar + '\nreturn { nextFixedRenewal, nextSolarRenewal, nextLunarRenewal, formatDateInputInTimezone };'
)();

describe('下一个续订日', () => {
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

  it('非固定日的公历循环订阅也可从多年前开始，跳过已经结束的周期', () => {
    expect(nextSolarRenewal('2026-12-22', '2019-08-07', 1, 'month')).toBe('2027-01-07');
    expect(nextSolarRenewal('2026-12-22', '2019-12-25', 1, 'year')).toBe('2026-12-25');
    expect(nextSolarRenewal('2026-12-22', '2019-01-01', 1, 'day')).toBe('2026-12-23');
    expect(nextSolarRenewal('2026-12-22', '2026-12-23', 7, 'day')).toBe('2026-12-30');
  });

  it('历史农历周期也能推至下一期，按天计算可跨年', () => {
    expect(nextLunarRenewal('2026-12-22', '2019-08-07', 1, 'month')).toBe('2027-01-14');
    expect(nextLunarRenewal('2026-12-22', '2023-01-22', 1, 'year')).toBe('2027-02-06');
    expect(nextLunarRenewal('2026-12-31', '2019-08-07', 1, 'day')).toBe('2027-01-01');
  });
});

describe('分类标签多选', () => {
  const separator = adminPage.slice(adminPage.indexOf('    const categorySeparator'), adminPage.indexOf('    const categoryFilter ='));
  const categoryFunctions = adminPage.slice(adminPage.indexOf('    function normalizeCategoryTokens('),
    adminPage.indexOf('    function selectedCategories('));
  const { toggleCategory, matchesCategories, categoryPresets } = new Function(
    separator + categoryFunctions + '\nreturn { toggleCategory, matchesCategories, categoryPresets };'
  )();

  it('预设支持叠加和取消，补全逗号后的标签不会覆盖前面的标签', () => {
    expect(categoryPresets).toEqual(['自动', '手动']);
    expect(toggleCategory('工作', '自动', '')).toBe('工作, 自动');
    expect(toggleCategory('工作，手', '手动', '手')).toBe('工作, 手动');
    expect(toggleCategory('工作, 手动', '工作', '')).toBe('手动');
    expect(toggleCategory('工作, 工', '工作', '工')).toBe('工作');
  });

  it('分类值支持单选、多选任一和同时满足，按完整标签匹配并兼容旧分隔符', () => {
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
    adminPage.slice(adminPage.indexOf('    function escapeHtml('), adminPage.indexOf('    // 农历转换工具函数')) +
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

  it('re-renders the subscription table when the lunar display checkbox changes', () => {
    expect(adminPage).toMatch(
      /listShowLunar\.addEventListener\(['"]change['"],\s*handleListLunarToggle\)/
    );
  });
});
