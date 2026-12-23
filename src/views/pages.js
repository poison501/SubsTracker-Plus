import themeResourcesHtml from './theme-resources.html';
import adminNav from './adminNav.html';
import paymentEditor from './paymentEditor.html';
import loginPageHtml from './loginPage.html';
import adminPageHtml from './adminPage.html';
import configPageHtml from './configPage.html';
import dashboardPageHtml from './dashboardPage.html';
import notifyLogsPageHtml from './notifyLogsPage.html';
import paymentMethodsPageHtml from './paymentMethodsPage.html';
import billsPageHtml from './billsPage.html';

const links = [
  ['/admin/dashboard', 'chart-line', '仪表盘'],
  ['/admin', 'list', '订阅列表'],
  ['/admin/bills', 'receipt', '账单明细'],
  ['/admin/payment-methods', 'credit-card', '支付方式'],
  ['/admin/notify-logs', 'history', '通知历史'],
  ['/admin/config', 'cog', '系统配置'],
  ['/api/logout', 'sign-out-alt', '退出登录']
];

function renderLinks(path, mobile) {
  return links.map(([href, icon, text]) => {
    const active = path === href;
    const hover = href === '/api/logout' ? 'hover:text-red-600' : 'hover:text-indigo-600';
    const desktopClass = 'border-b-2 px-3 py-2 rounded-md text-sm font-medium transition ' +
      (active ? 'text-indigo-600 border-indigo-600' : 'text-gray-700 border-transparent hover:border-gray-300 ' + hover);
    const mobileClass = 'block px-3 py-3 rounded-md text-base font-medium ' +
      (active ? 'text-indigo-600 bg-indigo-50' : 'text-gray-700 hover:bg-gray-50 ' + hover);
    return '<a href="' + href + '" class="' + (mobile ? mobileClass : desktopClass) + '"' +
      (active ? ' aria-current="page"' : '') + '><i class="fas fa-' + icon +
      (mobile ? ' w-6 text-center mr-2' : ' mr-1') + '"></i>' + text + '</a>';
  }).join('\n');
}

function renderPage(html, path) {
  return html.replace(/\$\{themeResources\}/g, () => themeResourcesHtml)
    .replace('<!-- privacyToggle -->', () => `<button type="button" id="privacyToggle" class="privacy-toggle"
      aria-label="隐藏敏感信息" aria-pressed="false" title="隐藏敏感信息">
      <i class="far fa-eye" aria-hidden="true"></i>
    </button><script src="/js/lib/privacy.js"></script>`)
    .replace('<!-- paymentEditor -->', () => paymentEditor)
    .replace('<!-- adminNav -->', () => adminNav
      .replace('<!-- desktopLinks -->', () => renderLinks(path, false))
      .replace('<!-- mobileLinks -->', () => renderLinks(path, true)));
}

export const loginPage = renderPage(loginPageHtml, '/');
export const adminPage = renderPage(adminPageHtml, '/admin');
export const configPage = renderPage(configPageHtml, '/admin/config');
export const notifyLogsPage = renderPage(notifyLogsPageHtml, '/admin/notify-logs');
export const paymentMethodsPage = renderPage(paymentMethodsPageHtml, '/admin/payment-methods');
export const billsPage = renderPage(billsPageHtml, '/admin/bills');
const dashboardPageRendered = renderPage(dashboardPageHtml, '/admin/dashboard');

export function dashboardPage() {
  return dashboardPageRendered;
}
