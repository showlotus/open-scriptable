interface LedgerRecord {
  id: string;
  amount: number;
  datetime: string;
  categoryId: string;
  category: string;
  note: string;
}

interface LedgerCategory {
  id: string;
  name: string;
}

async function render() {
  // ===== 配置 =====
  const fm = FileManager.iCloud();
  const DIR_NAME = '记账';
  const CATEGORY_FILE = 'categories.json.txt';
  const dirPath = fm.joinPath(fm.documentsDirectory(), DIR_NAME);
  const categoryPath = fm.joinPath(dirPath, CATEGORY_FILE);

  // ===== 存储层 =====
  function ensureDir() {
    if (!fm.fileExists(dirPath)) fm.createDirectory(dirPath, true);
  }

  function yearFromDatetime(datetime: string): string {
    const matched = String(datetime || '').match(/^(\d{4})/);
    return matched ? matched[1] : '';
  }

  function yearFilePath(year: string) {
    return fm.joinPath(dirPath, `${year}.jsonl.txt`);
  }

  function listYears(): string[] {
    ensureDir();
    try {
      return fm
        .listContents(dirPath)
        .filter(name => /^\d{4}\.jsonl\.txt$/.test(name))
        .map(name => name.slice(0, 4))
        .sort((a, b) => b.localeCompare(a));
    } catch (e) {
      return [];
    }
  }

  async function loadYearRecords(year: string): Promise<LedgerRecord[]> {
    ensureDir();
    if (!/^\d{4}$/.test(year)) return [];
    const path = yearFilePath(year);
    if (!fm.fileExists(path)) return [];
    try {
      if (fm.isFileDownloaded && !fm.isFileDownloaded(path)) {
        await fm.downloadFileFromiCloud(path);
      }
    } catch (e) {}

    const text = (fm.readString(path) || '').replace(/^\uFEFF/, '');
    return text
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .map(line => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  function saveYearRecords(year: string, records: LedgerRecord[]) {
    ensureDir();
    const path = yearFilePath(year);
    if (records.length === 0) {
      if (fm.fileExists(path)) {
        try {
          fm.remove(path);
        } catch (e) {}
      }
      return;
    }
    const text = records.map(r => JSON.stringify(r)).join('\n');
    fm.writeString(path, text + '\n');
  }

  function newCategoryId(existing: LedgerCategory[]): string {
    let id = '';
    do {
      id = 'cat_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    } while (existing.some(c => c.id === id));
    return id;
  }

  // 分类列表由分类管理页写入 categories.json.txt，编辑页只读且不内置兜底分类
  async function loadCategories(): Promise<LedgerCategory[]> {
    ensureDir();
    if (!fm.fileExists(categoryPath)) return [];
    try {
      if (fm.isFileDownloaded && !fm.isFileDownloaded(categoryPath)) {
        await fm.downloadFileFromiCloud(categoryPath);
      }
    } catch (e) {}

    let text = '';
    try {
      text = fm.readString(categoryPath) || '';
    } catch (e) {
      return [];
    }
    try {
      const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
      if (!Array.isArray(parsed)) return [];
      const seenIds = new Set<string>();
      const seenNames = new Set<string>();
      const list: LedgerCategory[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const id = String((item as any).id || '').trim();
        const name = String((item as any).name || '').trim();
        if (!id || !name || /[\r\n]/.test(name) || seenIds.has(id) || seenNames.has(name)) continue;
        seenIds.add(id);
        seenNames.add(name);
        list.push({ id, name });
      }
      return list;
    } catch (e) {
      return [];
    }
  }

  // 分类管理页是 categories.json.txt 的唯一写入方；顶层直接是分类数组
  function saveCategories(categories: LedgerCategory[]) {
    ensureDir();
    const list: LedgerCategory[] = [];
    for (const c of categories) {
      const id = String(c.id || '').trim();
      const name = String(c.name || '').trim();
      if (!id || !name) continue;
      list.push({ id, name });
    }
    const text = list.length ? '[\n' + list.map(c => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n' : '[]\n';
    fm.writeString(categoryPath, text);
  }

  // ===== 工具 =====
  function pad(n: number) {
    return String(n).padStart(2, '0');
  }
  function dateKey(d: Date = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function timeKey(d: Date) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatAmount(n: number) {
    const num = Number(n);
    if (!Number.isFinite(num)) return '0.00';
    const sign = num < 0 ? '-' : num > 0 ? '+' : '';
    return sign + Math.abs(num).toFixed(2);
  }

  function amountColor(n: number) {
    return new Color(Number(n) < 0 ? 'ff453a' : '30d158');
  }

  async function presentMessage(title: string, message: string | number) {
    const alert = new Alert();
    alert.title = title;
    alert.message = String(message ?? '');
    alert.addAction('OK');
    await alert.presentAlert();
  }

  async function chooseAction(title: string, choices: string[]) {
    const alert = new Alert();
    alert.title = title;
    choices.forEach(c => alert.addAction(c));
    alert.addCancelAction('取消');
    // 保持 alert 引用直到关闭，避免对象被回收导致 Promise 无法完成
    return await alert.presentAlert();
  }

  async function inputText(title: string, initial: string, placeholder = '', decimalKeyboard = false) {
    const alert = new Alert();
    alert.title = title;
    const textField = alert.addTextField(placeholder, String(initial ?? ''));
    if (decimalKeyboard && textField && typeof textField.setDecimalPadKeyboard === 'function') {
      textField.setDecimalPadKeyboard();
    }
    alert.addAction('确定');
    alert.addCancelAction('取消');
    const idx = await alert.presentAlert();
    if (idx < 0) return null;
    return alert.textFieldValue(0);
  }

  // ===== 管理面板（WebView 界面 + 原生输入控件） =====
  function buildManageHtml(
    recentRecords: Array<LedgerRecord & { year: string }>,
    totalCount: number,
    categories: LedgerCategory[],
    currentYear: string,
  ) {
    // 注入数据时转义 <，避免备注或分类名中出现 </script> 截断
    const recentData = JSON.stringify(recentRecords).replace(/</g, '\\u003c');
    const categoryData = JSON.stringify(categories).replace(/</g, '\\u003c');
    const currentYearData = JSON.stringify(currentYear).replace(/</g, '\\u003c');

    // 按当前 iOS 系统主版本选择圆角半径：
    // iOS 27 起页面基准圆角 34pt；iOS 26 为 26pt；旧系统 10pt
    // 列表分组卡片在 iOS 26+ 维持 26pt
    let iosMajor = 18;
    try {
      const matched = String(Device.systemVersion()).match(/^(\d+)/);
      if (matched) iosMajor = Number(matched[1]);
    } catch (e) {}
    const pageRadius = iosMajor >= 27 ? 34 : iosMajor >= 26 ? 26 : 10;
    const cardRadius = iosMajor >= 26 ? 26 : 10;

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<style>
  :root {
    --bg: #f2f2f7;
    --card: #ffffff;
    --label: #000000;
    --secondary: rgba(60, 60, 67, 0.6);
    --tertiary: rgba(60, 60, 67, 0.3);
    --separator: rgba(60, 60, 67, 0.29);
    --pressed: #e3e3e4;
    --blue: #007aff;
    --red: #ff3b30;
    --page-shadow: rgba(0, 0, 0, 0.18);
    /* 跟随当前 iOS 系统圆角：iOS 27 页面 34px，iOS 26 为 26px，旧系统 10px；卡片 iOS 26+ 26px */
    --page-radius: ${pageRadius}px;
    --card-radius: ${cardRadius}px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #000000;
      --card: #1c1c1e;
      --label: #ffffff;
      --secondary: rgba(235, 235, 245, 0.6);
      --tertiary: rgba(235, 235, 245, 0.3);
      --separator: rgba(84, 84, 88, 0.65);
      --pressed: #2e2e31;
      --blue: #0a84ff;
      --red: #ff453a;
      --page-shadow: rgba(0, 0, 0, 0.6);
    }
  }
  * {
    box-sizing: border-box;
    -webkit-tap-highlight-color: transparent;
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }
  html, body {
    margin: 0;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--label);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
    font-variant-numeric: tabular-nums;
    touch-action: manipulation;
  }
  #stage { position: relative; width: 100%; height: 100%; overflow: hidden; }
  .page {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    box-shadow: -12px 0 30px rgba(0, 0, 0, 0);
    transition: transform 0.28s cubic-bezier(0.32, 0.72, 0, 1), box-shadow 0.24s ease-out;
    will-change: transform;
  }
  #listPage { transform: translateX(0); }
  #editPage, #allPage, #settingsPage, #categoryPage {
    transform: translateX(100%);
    z-index: 2;
    border-radius: var(--page-radius);
    overflow: hidden;
  }
  #categoryPage { z-index: 3; }
  #editPage { z-index: 4; }
  /* 左边缘滑动时给当前页加全局阴影，与上一级页面形成层级 */
  #stage.swiping #editPage,
  #stage.swiping #allPage,
  #stage.swiping #settingsPage,
  #stage.swiping #categoryPage {
    box-shadow: -12px 0 30px var(--page-shadow);
  }
  #stage.editing:not(.all-open) #listPage,
  #stage.settings-open #listPage,
  #stage.all-open #listPage { transform: translateX(-28%); }
  #stage.editing.all-open #allPage { transform: translateX(-28%); }
  #stage.editing #editPage,
  #stage.all-open #allPage,
  #stage.settings-open #settingsPage,
  #stage.category-open #categoryPage {
    transform: translateX(0);
    /* 点击行滑入时阴影由透明渐变加深到满，形成层级分离 */
    box-shadow: -12px 0 30px var(--page-shadow);
  }
  /* 分类管理从设置页推入时，设置页同步左移让出层级 */
  #stage.category-open #settingsPage { transform: translateX(-28%); }
  /* 进入二级页面时放缓转场 */
  #stage.editing .page,
  #stage.all-open .page,
  #stage.settings-open .page,
  #stage.category-open .page { transition-duration: 0.45s; }

  .nav {
    position: relative;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    padding: calc(env(safe-area-inset-top) + 8px) 16px 6px;
    min-height: 44px;
  }
  .nav-inline { justify-content: space-between; }
  /* 滚动后顶部导航栏底部出现 hairline（首页大标题滚出时显示） */
  .nav-list::after,
  .nav-inline::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 1px;
    background: var(--separator);
    transform: scaleY(0.5);
    transform-origin: bottom;
    opacity: 0;
    transition: opacity 0.18s ease;
  }
  #listPage.list-scrolled .nav-list::after,
  .page.nav-scrolled .nav-inline::after { opacity: 1; }
  .list-nav-title {
    opacity: 0;
    transition: opacity 0.18s ease;
  }
  #listPage.list-scrolled .list-nav-title { opacity: 1; }
  .large-header {
    padding: 2px 0 10px;
  }
  .title-large {
    margin: 0;
    padding: 0;
    font-size: 30px;
    font-weight: 700;
    line-height: 1.2;
    letter-spacing: 0.2px;
  }
  .title-sub {
    margin-top: 4px;
    font-size: 13px;
    color: var(--secondary);
  }
  .header-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 4px;
  }
  .header-meta .title-sub { margin-top: 0; }
  .header-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .header-left .title-sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .all-header {
    margin-top: 0;
    padding: 4px 0 10px;
  }
  .all-entry { margin-top: 16px; }
  /* 年度收支汇总卡片 */
  .summary-card {
    margin-bottom: 12px;
    padding: 0 16px;
  }
  .summary-row {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 48px;
  }
  .summary-row + .summary-row::before {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 1px;
    background: var(--separator);
    transform: scaleY(0.5);
    transform-origin: top;
  }
  .summary-label {
    display: flex;
    align-items: baseline;
    gap: 5px;
    flex-shrink: 0;
    font-size: 15px;
    font-weight: 500;
    color: var(--label);
    white-space: nowrap;
  }
  .summary-count {
    font-size: 12px;
    color: var(--secondary);
  }
  .summary-amount {
    flex: 1;
    min-width: 0;
    text-align: right;
    font-size: 15px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .year-btn {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
    min-height: 44px;
    margin: -13px 0;
    padding: 0;
    border: none;
    background: none;
    color: var(--blue);
    font-family: inherit;
    font-size: 13px;
    font-weight: 500;
    line-height: 18px;
    white-space: nowrap;
  }
  .year-btn:active { opacity: 0.4; }
  .year-chev { flex-shrink: 0; display: block; }
  /* 页头辅助操作：纯文字，视觉紧凑，热区扩展到 44px 高 */
  .header-action {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    min-height: 44px;
    margin: -13px 0 -13px 12px;
    padding: 0 0 0 12px;
    border: none;
    background: none;
    color: var(--blue);
    font-family: inherit;
    font-size: 13px;
    font-weight: 500;
    line-height: 18px;
  }
  .header-action:active { opacity: 0.4; }
  .title-inline {
    flex: 1;
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    text-align: center;
  }
  .back-btn {
    display: flex;
    align-items: center;
    gap: 3px;
    border: none;
    background: none;
    color: var(--blue);
    font-size: 15px;
    font-family: inherit;
    padding: 6px 0;
    width: 80px;
  }
  .back-btn:active { opacity: 0.4; }
  .nav-right { width: 80px; flex-shrink: 0; }
  .nav-text-btn {
    flex-shrink: 0;
    width: 80px;
    border: none;
    background: none;
    color: var(--blue);
    font-family: inherit;
    font-size: 15px;
    font-weight: 400;
    text-align: right;
    padding: 6px 0;
  }
  .nav-text-btn:active { opacity: 0.4; }
  .nav-text-btn:disabled { color: var(--tertiary); opacity: 1; }
  /* 返回箭头：细线圆角 SVG，接近 iOS 原生 chevron */
  .back-chev { flex-shrink: 0; display: block; }

  .scroll {
    flex: 1;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    padding: 0 16px calc(env(safe-area-inset-bottom) + 24px);
  }
  .group {
    background: var(--card);
    border-radius: var(--card-radius);
    overflow: hidden;
  }
  .row, .cell {
    position: relative;
    display: flex;
    align-items: center;
    padding: 10px 16px;
    background: var(--card);
  }
  /* 列表行左滑容器：底层红色删除按钮，上层 .row 跟随滑动 */
  .swipe-row {
    position: relative;
    overflow: hidden;
    background: var(--card);
  }
  /* 首/尾行跟随卡片圆角裁剪，避免圆角处透出底层删除按钮的红色 */
  .group > .swipe-row:first-child {
    border-top-left-radius: var(--card-radius);
    border-top-right-radius: var(--card-radius);
  }
  .group > .swipe-row:last-child {
    border-bottom-left-radius: var(--card-radius);
    border-bottom-right-radius: var(--card-radius);
  }
  .swipe-row .row {
    transition: transform 0.28s cubic-bezier(0.32, 0.72, 0, 1);
  }
  .swipe-delete {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 80px;
    border: none;
    background: var(--red);
    color: #ffffff;
    font-family: inherit;
    font-size: 15px;
    font-weight: 500;
    padding: 0;
    /* 默认不显示，开始左滑时再由 JS 设为 visible，避免圆角边缘透出红色 */
    visibility: hidden;
  }
  .swipe-delete:active { opacity: 0.8; }
  /* 首/尾行删除按钮跟随卡片圆角 */
  .group > .swipe-row:first-child .swipe-delete {
    border-top-right-radius: var(--card-radius);
  }
  .group > .swipe-row:last-child .swipe-delete {
    border-bottom-right-radius: var(--card-radius);
  }
  .row { min-height: 56px; }
  .cell { min-height: 52px; }
  /* 分割线挂在 .swipe-row 上，不随 .row 内容滑动 */
  .swipe-row + .swipe-row::before, .cell + .cell::before {
    content: "";
    position: absolute;
    left: 16px;
    right: 0;
    top: 0;
    height: 1px;
    background: var(--separator);
    transform: scaleY(0.5);
    transform-origin: top;
    z-index: 1;
  }
  .row-main { flex: 1; min-width: 0; }
  .row-title {
    font-size: 15px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* 账目行：第一行分类+备注、第二行时间；金额整行垂直居中右对齐 */
  .record-title {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .record-cat {
    flex-shrink: 0;
    max-width: 55%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .record-note {
    flex: 1;
    min-width: 0;
    font-size: 12px;
    font-weight: 400;
    color: var(--secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .record-amount {
    flex-shrink: 0;
    align-self: center;
    margin-left: 12px;
    font-size: 15px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  /* 暂时隐藏账目条目行尾箭头；后续恢复时移除此规则即可 */
  #list .row::after,
  #allList .row::after { display: none; }
  /* 隐藏箭头后，列表分割线与顶部汇总卡片内容等宽（左右各内缩 16px） */
  #list .swipe-row + .swipe-row::before,
  #allList .swipe-row + .swipe-row::before { right: 16px; }
  /* 行尾箭头用伪元素绘制，避免为每行创建 SVG 节点，降低大列表渲染成本 */
  .row::after {
    content: "";
    flex-shrink: 0;
    display: block;
    width: 6px;
    height: 11px;
    margin-left: 4px;
    background-color: var(--tertiary);
    -webkit-mask-image: url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%207%2013'%3E%3Cpath%20d='M0.9%201.3L6.1%206.5L0.9%2011.7'%20fill='none'%20stroke='%23000'%20stroke-width='1.4'%20stroke-linecap='round'%20stroke-linejoin='round'/%3E%3C/svg%3E");
    -webkit-mask-position: center;
    -webkit-mask-repeat: no-repeat;
    -webkit-mask-size: contain;
    mask-image: url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%207%2013'%3E%3Cpath%20d='M0.9%201.3L6.1%206.5L0.9%2011.7'%20fill='none'%20stroke='%23000'%20stroke-width='1.4'%20stroke-linecap='round'%20stroke-linejoin='round'/%3E%3C/svg%3E");
    mask-position: center;
    mask-repeat: no-repeat;
    mask-size: contain;
  }
  .row-sub {
    margin-top: 3px;
    font-size: 12px;
    color: var(--secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .empty { text-align: center; padding: 64px 16px; }
  .empty-title { font-size: 16px; color: var(--label); }
  .empty-sub { margin-top: 6px; font-size: 12px; color: var(--secondary); }
  /* 编辑页底部删除记录 */
  .edit-delete-group { margin-top: 24px; }
  .edit-delete-btn {
    justify-content: center;
    color: var(--red);
    font-size: 15px;
    font-weight: 500;
  }

  .swipe-row.pressed .row { background: var(--pressed); }
  .cell:active, .cell.pressed { background: var(--pressed); }
  /* 按下时隐藏所在行顶部和下一行顶部的分割线，避免叠加变深或露出边界 */
  .swipe-row.pressed::before, .cell.pressed::before, .cell:active::before { background: transparent; }
  .swipe-row.pressed + .swipe-row::before, .cell.pressed + .cell::before, .cell:active + .cell::before { background: transparent; }
  .cell-label { flex-shrink: 0; font-size: 15px; color: var(--label); }
  .cell-value {
    flex: 1;
    text-align: right;
    font-size: 15px;
    color: var(--secondary);
    margin: 0 4px 0 12px;
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* 行尾箭头：SVG 细线圆角 chevron，接近 iOS 原生 disclosure indicator */
  .cell-chev {
    flex-shrink: 0;
    display: block;
    color: var(--tertiary);
    margin-left: 4px;
  }
  /* 分类管理页 */
  .cat-row { min-height: 52px; }
  .cat-row .row-title { font-weight: 500; }
  .cat-add-group { margin-top: 24px; }
  .cat-add-btn {
    width: 100%;
    gap: 8px;
    border: none;
    font-family: inherit;
    font-size: 15px;
    color: var(--blue);
    min-height: 52px;
  }
  .cat-plus { flex-shrink: 0; display: block; }
  .cat-edit-row {
    padding: 4px 6px;
    transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .cat-edit-row:first-child {
    border-top-left-radius: var(--card-radius);
    border-top-right-radius: var(--card-radius);
  }
  .cat-edit-row:last-child {
    border-bottom-left-radius: var(--card-radius);
    border-bottom-right-radius: var(--card-radius);
  }
  #catList.dragging { overflow: visible; }
  .cat-edit-row.dragging {
    position: relative;
    z-index: 3;
    background: var(--card);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
    transition: none !important;
  }
  .cat-edit-row.dragging .cat-grip { color: var(--secondary); }
  .cat-minus {
    flex-shrink: 0;
    width: 44px;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: none;
    padding: 0;
    color: var(--red);
  }
  .cat-minus:active { opacity: 0.6; }
  .cat-minus svg { display: block; }
  .cat-edit-name {
    flex: 1;
    min-width: 0;
    margin-left: 2px;
    font-size: 15px;
    font-weight: 500;
    color: var(--label);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cat-grip {
    flex-shrink: 0;
    width: 44px;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--tertiary);
    touch-action: none;
  }
  .cat-grip svg { display: block; }
  /* iOS 连续曲率圆角（continuous corners）：
     Safari 27.3+ / Chrome 139+ 支持 corner-shape，仅改变角的曲率形状，不改规范半径 */
  @supports (corner-shape: squircle) {
    #editPage,
    #allPage,
    #settingsPage,
    #categoryPage,
    .group,
    .group > .swipe-row:first-child,
    .group > .swipe-row:last-child,
    .cat-edit-row:first-child,
    .cat-edit-row:last-child,
    .group > .swipe-row:first-child .swipe-delete,
    .group > .swipe-row:last-child .swipe-delete {
      corner-shape: squircle;
    }
  }
</style>
</head>
<body>
<div id="stage">
  <div id="listPage" class="page">
    <div class="nav nav-list">
      <h1 class="title-inline list-nav-title">账本</h1>
    </div>
    <div class="scroll" id="listScroll">
      <div class="large-header">
        <h1 class="title-large">账本</h1>
        <div class="header-meta">
          <div class="header-left">
            <div class="title-sub" id="recentSub">最近记录</div>
          </div>
          <button class="header-action" data-action="open-settings">设置</button>
        </div>
      </div>
      <div id="empty" class="empty" style="display: none;">
        <div class="empty-title">暂无记录</div>
        <div class="empty-sub">去快捷指令记一笔</div>
      </div>
      <div class="group" id="list"></div>
      <div class="group all-entry" id="allEntry" style="display: none;">
        <div class="cell" data-action="open-all">
          <span class="cell-label">全部记录</span>
          <span class="cell-value" id="allEntryCount"></span>
          <svg class="cell-chev" width="6" height="11" viewBox="0 0 7 13" fill="none" aria-hidden="true"><path d="M0.9 1.3L6.1 6.5L0.9 11.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
      </div>
    </div>
  </div>
  <div id="allPage" class="page">
    <div class="nav nav-inline">
      <button class="back-btn" data-action="back-all"><svg class="back-chev" width="8" height="14" viewBox="0 0 11 19" fill="none" aria-hidden="true"><path d="M9.25 2L1.75 9.5L9.25 17" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>账本</button>
      <h1 class="title-inline">全部记录</h1>
      <span class="nav-right"></span>
    </div>
    <div class="scroll" id="allScroll">
      <div class="header-meta all-header">
        <div class="title-sub" id="allCount">共 0 条记录</div>
        <button class="year-btn" data-action="choose-year"><span id="activeYear">${currentYear}</span> 年<svg class="year-chev" width="8" height="5" viewBox="0 0 8 5" fill="none" aria-hidden="true"><path d="M1 1L4 3.8L7 1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </div>
      <div class="group summary-card" id="yearSummary" style="display: none;">
        <div class="summary-row">
          <div class="summary-label"><span>收入</span><span class="summary-count" id="incomeCount">0 笔</span></div>
          <div class="summary-amount" id="incomeTotal">0.00</div>
        </div>
        <div class="summary-row">
          <div class="summary-label"><span>支出</span><span class="summary-count" id="expenseCount">0 笔</span></div>
          <div class="summary-amount" id="expenseTotal">0.00</div>
        </div>
        <div class="summary-row">
          <span class="summary-label">结余</span>
          <span class="summary-amount" id="balanceTotal">0.00</span>
        </div>
      </div>
      <div id="allEmpty" class="empty" style="display: none;">
        <div class="empty-title">暂无记录</div>
        <div class="empty-sub">去快捷指令记一笔</div>
      </div>
      <div class="group" id="allList"></div>
    </div>
  </div>
  <div id="editPage" class="page">
    <div class="nav nav-inline">
      <button class="back-btn" data-action="back"><svg class="back-chev" width="8" height="14" viewBox="0 0 11 19" fill="none" aria-hidden="true"><path d="M9.25 2L1.75 9.5L9.25 17" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span id="editBackLabel">账本</span></button>
      <h1 class="title-inline">编辑记录</h1>
      <span class="nav-right"></span>
    </div>
    <div class="scroll" id="editScroll">
      <div class="group">
        <div class="cell" data-action="pick-amount">
          <span class="cell-label">金额</span>
          <span class="cell-value" id="f-amount"></span>
          <svg class="cell-chev" width="6" height="11" viewBox="0 0 7 13" fill="none" aria-hidden="true"><path d="M0.9 1.3L6.1 6.5L0.9 11.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
        <div class="cell" data-action="pick-category">
          <span class="cell-label">分类</span>
          <span class="cell-value" id="f-category"></span>
          <svg class="cell-chev" width="6" height="11" viewBox="0 0 7 13" fill="none" aria-hidden="true"><path d="M0.9 1.3L6.1 6.5L0.9 11.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
        <div class="cell" data-action="pick-date">
          <span class="cell-label">日期</span>
          <span class="cell-value" id="f-date"></span>
          <svg class="cell-chev" width="6" height="11" viewBox="0 0 7 13" fill="none" aria-hidden="true"><path d="M0.9 1.3L6.1 6.5L0.9 11.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
        <div class="cell" data-action="pick-note">
          <span class="cell-label">备注</span>
          <span class="cell-value" id="f-note"></span>
          <svg class="cell-chev" width="6" height="11" viewBox="0 0 7 13" fill="none" aria-hidden="true"><path d="M0.9 1.3L6.1 6.5L0.9 11.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
      </div>
      <div class="group edit-delete-group">
        <div class="cell edit-delete-btn" data-action="delete-draft">删除记录</div>
      </div>
    </div>
  </div>
  <div id="settingsPage" class="page">
    <div class="nav nav-inline">
      <button class="back-btn" data-action="back-settings"><svg class="back-chev" width="8" height="14" viewBox="0 0 11 19" fill="none" aria-hidden="true"><path d="M9.25 2L1.75 9.5L9.25 17" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>账本</button>
      <h1 class="title-inline">设置</h1>
      <span class="nav-right"></span>
    </div>
    <div class="scroll" id="settingsScroll">
      <div class="group" id="settingsList">
        <div class="cell" data-action="open-categories">
          <span class="cell-label">分类管理</span>
          <span class="cell-value"></span>
          <svg class="cell-chev" width="6" height="11" viewBox="0 0 7 13" fill="none" aria-hidden="true"><path d="M0.9 1.3L6.1 6.5L0.9 11.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
      </div>
    </div>
  </div>
  <div id="categoryPage" class="page">
    <div class="nav nav-inline">
      <button class="back-btn" data-action="back-categories"><svg class="back-chev" width="8" height="14" viewBox="0 0 11 19" fill="none" aria-hidden="true"><path d="M9.25 2L1.75 9.5L9.25 17" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>设置</button>
      <h1 class="title-inline">分类管理</h1>
      <button class="nav-text-btn" id="catEditBtn" data-action="toggle-cat-edit">编辑</button>
    </div>
    <div class="scroll" id="catScroll">
      <div id="catEmpty" class="empty" style="display: none;">
        <div class="empty-title">暂无分类</div>
        <div class="empty-sub">点击下方添加分类</div>
      </div>
      <div class="group" id="catList"></div>
      <div class="group cat-add-group">
        <div class="cell cat-add-btn" data-action="add-category">
          <svg class="cat-plus" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1.5V12.5M1.5 7H12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          <span>添加分类</span>
        </div>
      </div>
    </div>
  </div>
</div>
<script>
  var recentRecords = ${recentData};
  var totalRecordCount = ${totalCount};
  var currentYear = ${currentYearData};
  var selectedYear = currentYear;
  var yearRecords = [];
  var yearLoaded = false;
  var categories = ${categoryData}.slice();
  var catEditing = false;
  var draft = null;
  var editFromAll = false;
  // 全部记录页无限滚动：首批 30 条，每次追加 15 条
  var ALL_FIRST_BATCH = 30;
  var ALL_APPEND_BATCH = 15;
  var allRenderLimit = ALL_FIRST_BATCH;

  function formatAmount(n) {
    var num = Number(n);
    if (!isFinite(num)) return '0.00';
    var sign = num < 0 ? '-' : num > 0 ? '+' : '';
    return sign + Math.abs(num).toFixed(2);
  }

  function formatListDateTime(datetime, withYear) {
    var matched = String(datetime || '').match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:[ T](\\d{1,2}):(\\d{2}))?/);
    if (!matched) return String(datetime || '');
    var text = (withYear ? matched[1] + '年' : '') + parseInt(matched[2], 10) + '月' + parseInt(matched[3], 10) + '日';
    if (matched[4] != null) {
      text += ' ' + matched[4] + ':' + matched[5];
    }
    return text;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function sortedRecords(list) {
    return list.slice().sort(function (a, b) {
      var byTime = String(b.datetime || '').localeCompare(String(a.datetime || ''));
      if (byTime !== 0) return byTime;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
  }

  function tagYear(list, year) {
    var out = [];
    var items = list || [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      out.push({
        id: item.id,
        amount: item.amount,
        datetime: item.datetime,
        categoryId: item.categoryId,
        category: item.category,
        note: item.note,
        year: year
      });
    }
    return out;
  }

  function recordRowsHtml(list, scope) {
    var html = '';
    var sorted = sortedRecords(list);
    for (var i = 0; i < sorted.length; i++) {
      var r = sorted[i];
      var year = r.year || selectedYear;
      html += '<div class="swipe-row" data-swipe-id="' + scope + '-' + esc(r.id) + '">' +
        '<button class="swipe-delete" data-action="ask-delete" data-id="' + esc(r.id) + '" data-year="' + esc(year) + '">删除</button>' +
        '<div class="row" data-action="edit" data-id="' + esc(r.id) + '" data-scope="' + scope + '">' +
        '<div class="row-main">' +
        '<div class="row-title record-title">' +
        '<span class="record-cat">' + esc(r.category || '未分类') + '</span>' +
        (r.note ? '<span class="record-note">' + esc(r.note) + '</span>' : '') +
        '</div>' +
        '<div class="row-sub">' + esc(formatListDateTime(r.datetime, scope === 'home')) + '</div>' +
        '</div>' +
        '<div class="record-amount">' + esc(formatAmount(r.amount)) + '</div>' +
        '</div>' +
        '</div>';
    }
    return html;
  }

  var listTitleThreshold = -1;
  function updateListTitle() {
    var page = document.getElementById('listPage');
    var scrollEl = document.getElementById('listScroll');
    if (!page || !scrollEl) return;
    if (listTitleThreshold < 0) {
      var header = document.querySelector('.large-header');
      if (!header) return;
      // 大标题即将滚出视野时，切换为顶部居中标题
      listTitleThreshold = Math.max(header.offsetHeight - 12, 0);
    }
    if (openedSwipeId) closeOpenedSwipe();
    page.classList.toggle('list-scrolled', scrollEl.scrollTop > listTitleThreshold);
  }

  var listScrollEl = document.getElementById('listScroll');
  if (listScrollEl) listScrollEl.addEventListener('scroll', updateListTitle, { passive: true });

  // 二级页面滚动后，内容被顶部导航栏遮挡时在导航栏底部显示 hairline
  function syncNavScroll(pageId, scrollId) {
    var pageEl = document.getElementById(pageId);
    var scrollEl = document.getElementById(scrollId);
    if (!pageEl || !scrollEl) return;
    pageEl.classList.toggle('nav-scrolled', scrollEl.scrollTop > 0);
  }

  function resetPageScroll(pageId, scrollId) {
    var pageEl = document.getElementById(pageId);
    var scrollEl = document.getElementById(scrollId);
    if (scrollEl) scrollEl.scrollTop = 0;
    if (pageEl) pageEl.classList.remove('nav-scrolled');
  }

  function bindNavScrollBorder(pageId, scrollId) {
    var scrollEl = document.getElementById(scrollId);
    if (!scrollEl) return;
    scrollEl.addEventListener('scroll', function () { syncNavScroll(pageId, scrollId); }, { passive: true });
  }

  bindNavScrollBorder('allPage', 'allScroll');
  bindNavScrollBorder('settingsPage', 'settingsScroll');
  bindNavScrollBorder('categoryPage', 'catScroll');
  bindNavScrollBorder('editPage', 'editScroll');

  // 全部记录页无限滚动：滚动到距底部约半屏时追加下一批
  function appendMoreAllRows() {
    if (!yearLoaded || allRenderLimit >= yearRecords.length) return;
    var listEl = document.getElementById('allList');
    if (!listEl) return;
    var sorted = sortedRecords(yearRecords);
    var next = sorted.slice(allRenderLimit, allRenderLimit + ALL_APPEND_BATCH);
    if (!next.length) return;
    listEl.insertAdjacentHTML('beforeend', recordRowsHtml(next, 'all'));
    allRenderLimit += next.length;
  }

  function maybeAppendAllRows() {
    if (!yearLoaded || allRenderLimit >= yearRecords.length) return;
    var scrollEl = document.getElementById('allScroll');
    if (!scrollEl) return;
    var remaining = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
    if (remaining <= scrollEl.clientHeight * 0.5) appendMoreAllRows();
  }

  var allScrollEl = document.getElementById('allScroll');
  if (allScrollEl) allScrollEl.addEventListener('scroll', maybeAppendAllRows, { passive: true });

  function renderHome() {
    var listEl = document.getElementById('list');
    var emptyEl = document.getElementById('empty');
    var subEl = document.getElementById('recentSub');
    var entryEl = document.getElementById('allEntry');
    var entryCountEl = document.getElementById('allEntryCount');
    var hasRecords = totalRecordCount > 0;
    if (subEl) subEl.style.display = hasRecords ? '' : 'none';
    if (entryEl) entryEl.style.display = hasRecords ? '' : 'none';
    if (entryCountEl) entryCountEl.textContent = '共 ' + totalRecordCount + ' 条';
    if (!hasRecords || recentRecords.length === 0) {
      if (listEl) {
        listEl.style.display = 'none';
        listEl.innerHTML = '';
      }
      if (emptyEl) emptyEl.style.display = 'block';
      updateListTitle();
      return;
    }
    if (listEl) {
      listEl.style.display = 'block';
      listEl.innerHTML = recordRowsHtml(recentRecords, 'home');
    }
    if (emptyEl) emptyEl.style.display = 'none';
    updateListTitle();
  }

  function renderAll() {
    var yearEl = document.getElementById('activeYear');
    if (yearEl) yearEl.textContent = selectedYear;
    var countEl = document.getElementById('allCount');
    if (countEl) countEl.textContent = '共 ' + yearRecords.length + ' 条记录';
    var summaryEl = document.getElementById('yearSummary');
    var listEl = document.getElementById('allList');
    var emptyEl = document.getElementById('allEmpty');
    if (!yearLoaded) {
      if (summaryEl) summaryEl.style.display = 'none';
      if (listEl) {
        listEl.style.display = 'none';
        listEl.innerHTML = '';
      }
      if (emptyEl) emptyEl.style.display = 'none';
      return;
    }
    var incomeCount = 0;
    var incomeTotal = 0;
    var expenseCount = 0;
    var expenseTotal = 0;
    for (var j = 0; j < yearRecords.length; j++) {
      var itemAmount = Number(yearRecords[j].amount);
      if (itemAmount > 0) {
        incomeCount++;
        incomeTotal += itemAmount;
      } else if (itemAmount < 0) {
        expenseCount++;
        expenseTotal += itemAmount;
      }
    }
    var balanceTotal = incomeTotal + expenseTotal;
    if (summaryEl) summaryEl.style.display = yearRecords.length > 0 ? 'block' : 'none';
    var incomeCountEl = document.getElementById('incomeCount');
    var expenseCountEl = document.getElementById('expenseCount');
    var incomeTotalEl = document.getElementById('incomeTotal');
    var expenseTotalEl = document.getElementById('expenseTotal');
    var balanceTotalEl = document.getElementById('balanceTotal');
    if (incomeCountEl) incomeCountEl.textContent = incomeCount + ' 笔';
    if (expenseCountEl) expenseCountEl.textContent = expenseCount + ' 笔';
    if (incomeTotalEl) incomeTotalEl.textContent = formatAmount(incomeTotal);
    if (expenseTotalEl) expenseTotalEl.textContent = formatAmount(expenseTotal);
    if (balanceTotalEl) balanceTotalEl.textContent = formatAmount(balanceTotal);
    if (yearRecords.length === 0) {
      if (listEl) {
        listEl.style.display = 'none';
        listEl.innerHTML = '';
      }
      if (emptyEl) emptyEl.style.display = 'block';
      return;
    }
    if (listEl) {
      var sorted = sortedRecords(yearRecords);
      listEl.style.display = 'block';
      listEl.innerHTML = recordRowsHtml(sorted.slice(0, allRenderLimit), 'all');
    }
    if (emptyEl) emptyEl.style.display = 'none';
  }

  function sendAction(path) {
    // 附带时间戳+随机数，避免内容相同的 URL 被 WebView 去重、不再触发 shouldAllowRequest
    window.location.href = 'ledger://' + path +
      (path.indexOf('?') >= 0 ? '&' : '?') + '_=' + Date.now() + Math.random().toString(36).slice(2, 6);
  }

  function askDelete(id, year) {
    sendAction(
      'confirm-delete?id=' + encodeURIComponent(id) + '&year=' + encodeURIComponent(year || ''),
    );
  }

  function askDeleteDraft() {
    if (!draft) return;
    askDelete(draft.id, draft.year || '');
  }

  function startEdit(id, scope) {
    var source = scope === 'all' ? yearRecords : recentRecords;
    var found = null;
    for (var i = 0; i < source.length; i++) {
      if (source[i].id === id) { found = source[i]; break; }
    }
    if (!found) return;
    editFromAll = scope === 'all';
    var backLabelEl = document.getElementById('editBackLabel');
    if (backLabelEl) backLabelEl.textContent = editFromAll ? '全部记录' : '账本';
    draft = {
      id: found.id,
      year: found.year || selectedYear,
      amount: found.amount,
      datetime: found.datetime || '',
      categoryId: found.categoryId || '',
      category: found.category || '',
      note: found.note || ''
    };
    refreshEditFields();
    resetPageScroll('editPage', 'editScroll');
    document.getElementById('stage').classList.add('editing');
  }

  function goBack() {
    document.getElementById('stage').classList.remove('editing');
    renderHome();
    renderAll();
  }

  // ===== 全部记录页 =====
  function openAllPage() {
    closeOpenedSwipe();
    resetPageScroll('allPage', 'allScroll');
    // 每次进入都默认当前自然年，不做会话记忆
    selectedYear = currentYear;
    yearRecords = [];
    yearLoaded = false;
    allRenderLimit = ALL_FIRST_BATCH;
    renderAll();
    document.getElementById('stage').classList.add('all-open');
    sendAction('open-all');
  }

  function closeAllPage() {
    closeOpenedSwipe();
    document.getElementById('stage').classList.remove('all-open');
    renderHome();
  }

  // ===== 设置页 =====
  function openSettingsPage() {
    closeOpenedSwipe();
    resetPageScroll('settingsPage', 'settingsScroll');
    document.getElementById('stage').classList.add('settings-open');
  }

  function closeSettingsPage() {
    cancelCatDrag();
    closeOpenedSwipe();
    catEditing = false;
    var stage = document.getElementById('stage');
    stage.classList.remove('cat-editing');
    stage.classList.remove('category-open');
    stage.classList.remove('settings-open');
    renderCategories();
  }

  // ===== 分类管理页 =====
  var MINUS_SVG = '<svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="11" fill="currentColor"/><path d="M6.5 11H15.5" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/></svg>';
  var GRIP_SVG = '<svg width="16" height="12" viewBox="0 0 16 12" fill="none" aria-hidden="true"><path d="M1 1.5H15M1 6H15M1 10.5H15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  var catDrag = null;

  function syncCatEditButton() {
    var btn = document.getElementById('catEditBtn');
    if (!btn) return;
    btn.textContent = catEditing ? '完成' : '编辑';
    btn.disabled = categories.length === 0;
  }

  function renderCategories() {
    syncCatEditButton();
    var listEl = document.getElementById('catList');
    var emptyEl = document.getElementById('catEmpty');
    if (!listEl || !emptyEl) return;
    if (categories.length === 0) {
      listEl.style.display = 'none';
      emptyEl.style.display = 'block';
      listEl.innerHTML = '';
      return;
    }
    listEl.style.display = 'block';
    emptyEl.style.display = 'none';
    var html = '';
    for (var i = 0; i < categories.length; i++) {
      var cat = categories[i];
      var id = cat.id || '';
      var name = cat.name || '';
      if (catEditing) {
        html += '<div class="cell cat-edit-row" data-cat-index="' + i + '">' +
          '<button class="cat-minus" data-action="delete-category" data-id="' + esc(id) + '" aria-label="删除分类">' + MINUS_SVG + '</button>' +
          '<span class="cat-edit-name">' + esc(name) + '</span>' +
          '<span class="cat-grip" data-cat-grip="' + i + '">' + GRIP_SVG + '</span>' +
          '</div>';
      } else {
        html += '<div class="swipe-row" data-swipe-id="cat-' + i + '" data-cat-index="' + i + '">' +
          '<button class="swipe-delete" data-action="delete-category" data-id="' + esc(id) + '">删除</button>' +
          '<div class="row cat-row" data-action="rename-category" data-id="' + esc(id) + '">' +
          '<div class="row-main"><div class="row-title">' + esc(name) + '</div></div>' +
          '</div>' +
          '</div>';
      }
    }
    listEl.innerHTML = html;
  }

  function openCategoryPage() {
    closeOpenedSwipe();
    catEditing = false;
    var stage = document.getElementById('stage');
    stage.classList.remove('cat-editing');
    renderCategories();
    resetPageScroll('categoryPage', 'catScroll');
    stage.classList.add('settings-open');
    stage.classList.add('category-open');
    // 每次进入都重新读取文件，保证列表最新
    sendAction('load-categories');
  }

  function closeCategoryPage() {
    cancelCatDrag();
    closeOpenedSwipe();
    catEditing = false;
    var stage = document.getElementById('stage');
    stage.classList.remove('cat-editing');
    stage.classList.remove('category-open');
    renderCategories();
  }

  function toggleCatEdit() {
    if (!categories.length) return;
    closeOpenedSwipe();
    catEditing = !catEditing;
    document.getElementById('stage').classList.toggle('cat-editing', catEditing);
    renderCategories();
  }

  function startCatDrag(e) {
    if (!catEditing || e.touches.length !== 1) return;
    var el = e.target;
    if (!el || !el.closest) return;
    var gripEl = el.closest('.cat-grip');
    if (!gripEl) return;
    var rowEl = gripEl.closest('.cat-edit-row');
    var listEl = document.getElementById('catList');
    if (!rowEl || !listEl) return;
    var rows = Array.prototype.slice.call(listEl.querySelectorAll('.cat-edit-row'));
    var index = rows.indexOf(rowEl);
    if (index < 0) return;
    var rowH = rows[0].getBoundingClientRect().height;
    clearPressed();
    closeOpenedSwipe();
    catDrag = {
      rowEl: rowEl,
      listEl: listEl,
      rows: rows,
      index: index,
      target: index,
      startY: e.touches[0].clientY,
      rowH: rowH,
      active: false
    };
  }

  function cancelCatDrag() {
    if (!catDrag) return;
    var drag = catDrag;
    catDrag = null;
    drag.listEl.classList.remove('dragging');
    if (drag.active) {
      drag.rowEl.classList.remove('dragging');
      for (var i = 0; i < drag.rows.length; i++) drag.rows[i].style.transform = '';
    }
  }

  function finishCatDrag(cancelled) {
    if (!catDrag) return;
    var drag = catDrag;
    catDrag = null;
    drag.listEl.classList.remove('dragging');
    if (!drag.active) return;
    drag.rowEl.classList.remove('dragging');
    for (var i = 0; i < drag.rows.length; i++) drag.rows[i].style.transform = '';
    if (cancelled || drag.target === drag.index) return;
    var moved = categories.splice(drag.index, 1)[0];
    categories.splice(drag.target, 0, moved);
    renderCategories();
    var orderIds = categories.map(function (c) { return c.id; });
    sendAction('reorder-categories?order=' + encodeURIComponent(JSON.stringify(orderIds)));
  }

  function refreshEditFields() {
    if (!draft) return;
    var amountText = '';
    if (draft.amount != null && draft.amount !== '') {
      var amountNum = Number(draft.amount);
      amountText = isFinite(amountNum) ? formatAmount(amountNum) : String(draft.amount);
    }
    document.getElementById('f-amount').textContent = amountText;
    document.getElementById('f-category').textContent = draft.category || '未设置';
    document.getElementById('f-date').textContent = draft.datetime ? formatListDateTime(draft.datetime, true) : '未设置';
    document.getElementById('f-note').textContent = draft.note || '';
  }

  function pickAmount() {
    var initial = '';
    if (draft.amount != null && draft.amount !== '') {
      var amount = Number(draft.amount);
      if (isFinite(amount)) initial = String(Math.abs(amount));
    }
    sendAction('prompt?field=amount&kind=amount' +
      (initial !== '' ? '&initial=' + encodeURIComponent(initial) : ''));
  }

  function pickCategory() {
    sendAction('choose-category');
  }

  function pickDate() {
    var initial = '';
    if (draft.datetime) {
      initial = String(draft.datetime).replace(' ', 'T');
      if (initial.indexOf('T') < 0) initial += 'T00:00';
    }
    sendAction('prompt?field=datetime&kind=date' +
      (initial ? '&initial=' + encodeURIComponent(initial) : ''));
  }

  function pickNote() {
    sendAction('prompt?field=note&kind=text' +
      '&title=' + encodeURIComponent('备注') +
      '&initial=' + encodeURIComponent(draft.note || ''));
  }

  function saveDraft() {
    sendAction('save');
  }

  var suppressClick = false;
  var edgeSwipe = null;
  var swipeShadowTimer = null;

  document.addEventListener('click', function (e) {
    if (suppressClick) return;
    var el = e.target;
    if (!el || !el.closest) return;
    var target = el.closest('[data-action]');
    if (openedSwipeId) {
      // 点击已展开的行本身：先收起滑出的按钮，不进入编辑/重命名
      if (target && target.getAttribute('data-action') === 'edit') {
        var editWrap = target.closest('.swipe-row');
        if (editWrap && editWrap.getAttribute('data-swipe-id') === openedSwipeId) {
          closeOpenedSwipe();
          return;
        }
      }
      if (target && target.getAttribute('data-action') === 'rename-category') {
        var swipeWrap = target.closest('.swipe-row');
        if (swipeWrap && swipeWrap.getAttribute('data-swipe-id') === openedSwipeId) {
          closeOpenedSwipe();
          return;
        }
      }
      // 点击删除按钮以外的地方时，收起已展开的行
      var keepOpenAction = target ? target.getAttribute('data-action') : '';
      if (!target || (keepOpenAction !== 'ask-delete' && keepOpenAction !== 'delete-category')) closeOpenedSwipe();
    }
    if (!target) return;
    var action = target.getAttribute('data-action');
    var id = target.getAttribute('data-id') || '';
    var scope = target.getAttribute('data-scope') || '';
    var year = target.getAttribute('data-year') || '';
    if (action === 'edit') startEdit(id, scope);
    else if (action === 'ask-delete') askDelete(id, year);
    else if (action === 'delete-draft') askDeleteDraft();
    else if (action === 'back') goBack();
    else if (action === 'back-all') closeAllPage();
    else if (action === 'open-all') openAllPage();
    else if (action === 'pick-amount') pickAmount();
    else if (action === 'pick-category') pickCategory();
    else if (action === 'pick-date') pickDate();
    else if (action === 'pick-note') pickNote();
    else if (action === 'open-settings') openSettingsPage();
    else if (action === 'back-settings') closeSettingsPage();
    else if (action === 'open-categories') openCategoryPage();
    else if (action === 'choose-year') sendAction('choose-year');
    else if (action === 'back-categories') closeCategoryPage();
    else if (action === 'toggle-cat-edit') toggleCatEdit();
    else if (action === 'add-category') sendAction('add-category');
    else if (action === 'rename-category') sendAction('rename-category?id=' + encodeURIComponent(id));
    else if (action === 'delete-category') sendAction('delete-category?id=' + encodeURIComponent(id));
  });

  var pressedEl = null;
  function clearPressed() {
    if (pressedEl) {
      pressedEl.classList.remove('pressed');
      pressedEl = null;
    }
  }
  document.addEventListener('touchstart', function (e) {
    var el = e.target;
    if (!el || !el.closest) return;
    if (el.closest('.swipe-delete')) return;
    var target = el.closest('.swipe-row, .cell');
    if (!target) return;
    clearPressed();
    pressedEl = target;
    target.classList.add('pressed');
  }, { passive: true });
  document.addEventListener('touchend', clearPressed, { passive: true });
  document.addEventListener('touchcancel', clearPressed, { passive: true });
  document.addEventListener('touchmove', clearPressed, { passive: true });

  // 列表行：向左滑动露出红色删除按钮
  var SWIPE_WIDTH = 80;
  var SWIPE_DRAG = 0.7; // 基础阻尼：内容位移 = 手指位移 * 0.7
  var openedSwipeId = null;
  var rowSwipe = null;

  function closeOpenedSwipe() {
    if (!openedSwipeId) return;
    var id = openedSwipeId;
    var row = document.querySelector('.swipe-row[data-swipe-id="' + id + '"] .row');
    if (row) {
      row.style.transition = '';
      row.style.transform = '';
      var btn = row.parentNode ? row.parentNode.querySelector('.swipe-delete') : null;
      if (btn) {
        // 等行滑回覆盖后再隐藏删除按钮
        setTimeout(function () {
          if (openedSwipeId !== id) btn.style.visibility = '';
        }, 320);
      }
    }
    openedSwipeId = null;
  }

  document.addEventListener('touchstart', function (e) {
    var stage = document.getElementById('stage');
    if (stage.classList.contains('editing') || stage.classList.contains('cat-editing')) return;
    if (e.touches.length !== 1) return;
    var el = e.target;
    if (!el || !el.closest) return;
    if (el.closest('.swipe-delete') || el.closest('.cat-grip')) return;
    var swipeRowEl = el.closest('.swipe-row');
    if (!swipeRowEl) return;
    // 暂时禁用账目列表左滑删除，删除统一走编辑页；后续放开时移除此判断
    if (swipeRowEl.closest('#list, #allList')) return;
    var rowId = swipeRowEl.getAttribute('data-swipe-id') || '';
    var rowEl = swipeRowEl.querySelector('.row');
    if (!rowEl) return;
    var startOffset = openedSwipeId === rowId ? -SWIPE_WIDTH : 0;
    rowSwipe = {
      rowEl: rowEl,
      deleteEl: swipeRowEl.querySelector('.swipe-delete'),
      id: rowId,
      startX: e.touches[0].clientX,
      startY: e.touches[0].clientY,
      startOffset: startOffset,
      offset: startOffset,
      active: false
    };
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!rowSwipe) return;
    var t = e.touches[0];
    if (!t) return;
    var dx = t.clientX - rowSwipe.startX;
    var dy = t.clientY - rowSwipe.startY;
    if (!rowSwipe.active) {
      // 纵向为主：放弃横向滑动，让列表正常滚动
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 6) {
        rowSwipe = null;
        return;
      }
      if (Math.abs(dx) <= 10 || Math.abs(dy) > Math.abs(dx) * 0.8) return;
      rowSwipe.active = true;
      clearPressed();
      if (rowSwipe.deleteEl) rowSwipe.deleteEl.style.visibility = 'visible';
      if (openedSwipeId && openedSwipeId !== rowSwipe.id) closeOpenedSwipe();
      rowSwipe.rowEl.style.transition = 'none';
    }
    e.preventDefault();
    var raw = rowSwipe.startOffset + dx * SWIPE_DRAG;
    var offset;
    if (raw >= -SWIPE_WIDTH) {
      offset = Math.min(0, Math.max(-SWIPE_WIDTH, raw));
    } else {
      // 超出删除按钮宽度后进一步加阻尼（橡皮筋），越拖越难
      var over = -SWIPE_WIDTH - raw;
      offset = -SWIPE_WIDTH - Math.min(over * 0.25, 36);
    }
    rowSwipe.offset = offset;
    rowSwipe.rowEl.style.transform = 'translateX(' + offset + 'px)';
  }, { passive: false });

  function finishRowSwipe(cancelled) {
    if (!rowSwipe) return;
    var swipe = rowSwipe;
    rowSwipe = null;
    if (!swipe.active) return;
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 80);
    var open = !cancelled && swipe.offset <= -SWIPE_WIDTH / 2;
    swipe.rowEl.style.transition = '';
    if (open) {
      swipe.rowEl.style.transform = 'translateX(' + -SWIPE_WIDTH + 'px)';
      openedSwipeId = swipe.id;
    } else {
      swipe.rowEl.style.transform = '';
      if (openedSwipeId === swipe.id) openedSwipeId = null;
      if (swipe.deleteEl) {
        // 未展开：等行滑回覆盖后再隐藏删除按钮
        setTimeout(function () {
          if (openedSwipeId !== swipe.id) swipe.deleteEl.style.visibility = '';
        }, 320);
      }
    }
  }
  document.addEventListener('touchend', function () { finishRowSwipe(false); }, { passive: true });
  document.addEventListener('touchcancel', function () { finishRowSwipe(true); }, { passive: true });

  // 编辑页/全部记录页/设置页/分类页：任意区域向右滑，交互式返回上一页
  function activePageId() {
    var stage = document.getElementById('stage');
    if (stage.classList.contains('editing')) return 'editPage';
    if (stage.classList.contains('category-open')) return 'categoryPage';
    if (stage.classList.contains('settings-open')) return 'settingsPage';
    if (stage.classList.contains('all-open')) return 'allPage';
    return '';
  }

  function previousPageFor(pageId) {
    if (pageId === 'categoryPage') return document.getElementById('settingsPage');
    if (pageId === 'editPage' && document.getElementById('stage').classList.contains('all-open')) {
      return document.getElementById('allPage');
    }
    return document.getElementById('listPage');
  }

  document.addEventListener('touchstart', function (e) {
    var pageId = activePageId();
    if (!pageId) return;
    if (e.touches.length !== 1) return;
    var el = e.target;
    if (el && el.closest && (el.closest('.cat-grip') || el.closest('.cat-minus') || el.closest('.swipe-delete'))) return;
    if (catDrag) return;
    // 已展开删除按钮的行优先由行滑动收起，不触发页面返回
    if (openedSwipeId && el && el.closest) {
      var openedRow = el.closest('.swipe-row');
      if (openedRow && openedRow.getAttribute('data-swipe-id') === openedSwipeId) return;
    }
    var t = e.touches[0];
    var shadowAlpha = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 0.6 : 0.18;
    edgeSwipe = {
      pageId: pageId,
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      dx: 0,
      active: false,
      shadowAlpha: shadowAlpha
    };
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!edgeSwipe) return;
    var t = e.touches[0];
    if (!t) return;
    var dx = t.clientX - edgeSwipe.startX;
    var dy = t.clientY - edgeSwipe.startY;
    if (!edgeSwipe.active) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 6) {
        edgeSwipe = null;
        return;
      }
      // 横向位移需明显主导才激活，避免斜向滚动误触发返回
      if (dx <= 8 || Math.abs(dy) > Math.abs(dx) * 0.8) return;
      edgeSwipe.active = true;
      clearPressed();
      if (swipeShadowTimer) {
        clearTimeout(swipeShadowTimer);
        swipeShadowTimer = null;
      }
      document.getElementById('stage').classList.add('swiping');
    }
    var pageEl = document.getElementById(edgeSwipe.pageId);
    if (!pageEl) {
      edgeSwipe = null;
      document.getElementById('stage').classList.remove('swiping');
      return;
    }
    e.preventDefault();
    var width = window.innerWidth || 320;
    dx = Math.max(0, Math.min(dx, width));
    var progress = dx / width;
    edgeSwipe.dx = dx;
    var prevPage = previousPageFor(edgeSwipe.pageId);
    pageEl.style.transition = 'none';
    if (prevPage) prevPage.style.transition = 'none';
    pageEl.style.transform = 'translateX(' + dx + 'px)';
    if (prevPage) prevPage.style.transform = 'translateX(' + -28 * (1 - progress) + '%)';
    // 阴影浓度随滑出比例递减，快要完全滑出时几乎消失
    var shadowFade = 1 - progress;
    pageEl.style.boxShadow = '-12px 0 30px rgba(0, 0, 0, ' + (edgeSwipe.shadowAlpha * shadowFade).toFixed(3) + ')';
  }, { passive: false });

  function finishEdgeSwipe(cancelled) {
    if (!edgeSwipe) return;
    var swipe = edgeSwipe;
    edgeSwipe = null;
    if (!swipe.active) return;
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 80);
    var width = window.innerWidth || 320;
    var elapsed = Date.now() - swipe.startTime;
    // 慢滑：位移达到屏幕一半才返回；快滑：滑动耗时长在 250ms 内且位移超过 40px 即返回
    var quickFlick = swipe.dx > 40 && elapsed < 250;
    var draggedEnough = swipe.dx > width * 0.5;
    var shouldBack = !cancelled && (draggedEnough || quickFlick);
    var pageEl = document.getElementById(swipe.pageId);
    var prevPage = previousPageFor(swipe.pageId);
    var stage = document.getElementById('stage');
    if (!pageEl) {
      stage.classList.remove('swiping');
      return;
    }
    // 根据起点到终点的剩余距离动态计算动画时长：
    // 剩余距离越短 → 动画越慢（时长长）；剩余距离越长 → 动画越快（时长短）
    var remaining = shouldBack ? width - swipe.dx : swipe.dx;
    var ratio = Math.max(0, Math.min(1, remaining / width));
    var duration = 0.21 + (1 - ratio) * 0.26; // 0.21s ~ 0.47s
    // 吸附感：无过冲的强减速曲线，平稳吸到目标位置（不越界、不回弹）
    var settle = 'cubic-bezier(0.22, 1, 0.36, 1)';
    pageEl.style.transition =
      'transform ' + duration.toFixed(3) + 's ' + settle + ', box-shadow ' + duration.toFixed(3) + 's ease-in-out';
    if (prevPage) prevPage.style.transition = 'transform ' + duration.toFixed(3) + 's ' + settle;
    if (swipeShadowTimer) clearTimeout(swipeShadowTimer);
    requestAnimationFrame(function () {
      pageEl.style.transform = '';
      if (prevPage) prevPage.style.transform = '';
      if (shouldBack) {
        // 手势返回：滑出过程中阴影同步淡出到 0
        pageEl.style.boxShadow = '-12px 0 30px rgba(0, 0, 0, 0)';
        if (swipe.pageId === 'editPage') goBack();
        else if (swipe.pageId === 'categoryPage') closeCategoryPage();
        else if (swipe.pageId === 'settingsPage') closeSettingsPage();
        else closeAllPage();
      } else {
        // 未达阈值：弹回当前页并恢复阴影
        pageEl.style.boxShadow = '';
      }
      // 动画结束后清理内联过渡与阴影
      swipeShadowTimer = setTimeout(function () {
        stage.classList.remove('swiping');
        pageEl.style.transition = '';
        if (prevPage) prevPage.style.transition = '';
        pageEl.style.boxShadow = '';
        swipeShadowTimer = null;
      }, Math.round(duration * 1000) + 80);
    });
  }
  document.addEventListener('touchend', function () { finishEdgeSwipe(false); }, { passive: true });
  document.addEventListener('touchcancel', function () { finishEdgeSwipe(true); }, { passive: true });

  // 分类编辑模式：拖动手柄排序
  document.addEventListener('touchstart', function (e) {
    startCatDrag(e);
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!catDrag) return;
    var t = e.touches[0];
    if (!t) return;
    var dy = t.clientY - catDrag.startY;
    if (!catDrag.active) {
      if (Math.abs(dy) < 2) return;
      catDrag.active = true;
      catDrag.rowEl.classList.add('dragging');
      catDrag.listEl.classList.add('dragging');
    }
    e.preventDefault();
    var maxIndex = catDrag.rows.length - 1;
    var target = catDrag.index + Math.round(dy / catDrag.rowH);
    target = Math.max(0, Math.min(maxIndex, target));
    catDrag.target = target;
    catDrag.rowEl.style.transform = 'translateY(' + dy + 'px)';
    for (var i = 0; i < catDrag.rows.length; i++) {
      if (i === catDrag.index) continue;
      var row = catDrag.rows[i];
      if (target > catDrag.index && i > catDrag.index && i <= target) {
        row.style.transform = 'translateY(-' + catDrag.rowH + 'px)';
      } else if (target < catDrag.index && i >= target && i < catDrag.index) {
        row.style.transform = 'translateY(' + catDrag.rowH + 'px)';
      } else {
        row.style.transform = '';
      }
    }
  }, { passive: false });

  document.addEventListener('touchend', function () { finishCatDrag(false); }, { passive: true });
  document.addEventListener('touchcancel', function () { finishCatDrag(true); }, { passive: true });

  window.__onPromptResult = function (res) {
    if (!draft || !res) return;
    if (res.field === 'amount') draft.amount = res.value;
    else if (res.field === 'category') {
      draft.category = res.value;
      draft.categoryId = res.categoryId || '';
    } else if (res.field === 'datetime') {
      draft.datetime = res.value;
    } else if (res.field === 'note') draft.note = res.value;
    refreshEditFields();
    // 延迟到本次 evaluateJavaScript 回调完成后再发保存请求，
    // 避免在执行 JS 期间触发 location 导航导致回调丢失、native 队列卡死
    setTimeout(saveDraft, 0);
  };

  window.__getDraft = function () {
    return JSON.stringify(draft);
  };

  window.__onData = function (payload) {
    if (!payload) return;
    recentRecords = payload.recent || [];
    totalRecordCount = Number(payload.total) || 0;
    selectedYear = String(payload.year || selectedYear);
    yearRecords = tagYear(payload.records || [], selectedYear);
    yearLoaded = true;
    // 自动保存成功后只刷新底层列表与草稿年份，留在编辑页继续编辑
    if (payload.savedId && payload.savedYear && draft && draft.id === payload.savedId) {
      draft.year = String(payload.savedYear);
    }
    // 在编辑页确认删除后关闭编辑页并返回来源页
    var stageEl = document.getElementById('stage');
    var deletedDraft = !!(
      payload.deletedId &&
      draft &&
      draft.id === payload.deletedId &&
      stageEl.classList.contains('editing')
    );
    if (deletedDraft) {
      draft = null;
      stageEl.classList.remove('editing');
    }
    openedSwipeId = null;
    renderHome();
    renderAll();
  };

  window.__onYearData = function (payload) {
    if (!payload) return;
    openedSwipeId = null;
    selectedYear = String(payload.year || selectedYear);
    yearRecords = tagYear(payload.records || [], selectedYear);
    yearLoaded = true;
    // 进入页面或切换年份：重置为首批 30 条并回到顶部
    allRenderLimit = ALL_FIRST_BATCH;
    resetPageScroll('allPage', 'allScroll');
    renderAll();
  };

  window.__onCategories = function (list) {
    cancelCatDrag();
    openedSwipeId = null;
    categories = Array.isArray(list) ? list : [];
    if (!categories.length && catEditing) {
      catEditing = false;
      document.getElementById('stage').classList.remove('cat-editing');
    }
    renderCategories();
  };

  renderHome();
  renderAll();
  renderCategories();
</script>
</body>
</html>`;
  }

  async function presentManage() {
    const currentYear = dateKey().slice(0, 4);
    // 全部记录页默认年份：每次进入都取当前自然年，不做会话记忆
    let selectedYear = currentYear;

    // 首页最近记录：跨所有年份按时间倒序取最新 5 条，并统计总条数
    async function loadRecentData() {
      const entries: Array<LedgerRecord & { year: string }> = [];
      for (const year of listYears()) {
        const list = await loadYearRecords(year);
        for (const r of list) entries.push({ ...r, year });
      }
      entries.sort((a, b) => {
        const byTime = String(b.datetime || '').localeCompare(String(a.datetime || ''));
        if (byTime !== 0) return byTime;
        return String(b.id || '').localeCompare(String(a.id || ''));
      });
      return { recent: entries.slice(0, 5), total: entries.length };
    }

    const initialRecent = await loadRecentData();
    const categories = await loadCategories();
    const webView = new WebView();
    const queue: string[] = [];
    let busy = false;
    let processScheduled = false;

    function callWeb(fn: string, ...args: unknown[]) {
      const code =
        args.length === 0 ? `window.${fn}()` : `window.${fn}(${args.map(arg => JSON.stringify(arg)).join(',')})`;
      try {
        // 不等待 evaluateJavaScript 的 Promise：回调若因页面状态丢失，
        // 不能让 native 队列永久卡在 busy 状态
        const pending = webView.evaluateJavaScript(code);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (e) {}
    }

    // 写入后统一刷新首页最近记录、总条数与全部记录页当前年份数据
    async function pushData(meta?: { savedId?: string; savedYear?: string; deletedId?: string }) {
      const recent = await loadRecentData();
      const yearRecords = await loadYearRecords(selectedYear);
      callWeb('__onData', {
        recent: recent.recent,
        total: recent.total,
        year: selectedYear,
        records: yearRecords,
        savedId: meta && meta.savedId ? meta.savedId : '',
        savedYear: meta && meta.savedYear ? meta.savedYear : '',
        deletedId: meta && meta.deletedId ? meta.deletedId : '',
      });
    }

    function parseParams(url: string) {
      const q = url.split('?')[1] || '';
      const params: Record<string, string> = {};
      for (const pair of q.split('&')) {
        if (!pair) continue;
        const i = pair.indexOf('=');
        const key = i >= 0 ? pair.slice(0, i) : pair;
        const val = i >= 0 ? pair.slice(i + 1) : '';
        params[decodeURIComponent(key)] = decodeURIComponent(val);
      }
      return params;
    }

    async function handleAction(action: string, params: Record<string, string>) {
      if (action === 'prompt') {
        const field = params.field || '';
        const kind = params.kind;
        if (kind === 'text') {
          const value = await inputText(params.title || '', params.initial || '', params.placeholder || '');
          if (value === null) return;
          await callWeb('__onPromptResult', { field, value });
        } else if (kind === 'amount') {
          // 金额编辑拆成两步：先选支出/收入，再输入不带符号的金额
          const typeIdx = await chooseAction('选择金额类型', ['支出', '收入']);
          if (typeIdx < 0) return;
          const isExpense = typeIdx === 0;
          const value = await inputText(isExpense ? '支出金额' : '收入金额', params.initial || '', '0.00', true);
          if (value === null) return;
          const text = value.trim();
          const amount = Number(text);
          if (!text || !Number.isFinite(amount)) {
            await presentMessage('金额无效', text || '(空)');
            return;
          }
          const signed = Math.abs(amount) * (isExpense ? -1 : 1);
          await callWeb('__onPromptResult', { field, value: String(signed) });
        } else if (kind === 'date') {
          const picker = new DatePicker();
          picker.initialDate = params.initial ? new Date(params.initial) : new Date();
          const picked = await picker.pickDateAndTime();
          if (!picked) return;
          await callWeb('__onPromptResult', { field, value: `${dateKey(picked)} ${timeKey(picked)}` });
        }
        return;
      }

      if (action === 'open-all') {
        selectedYear = currentYear;
        const yearRecords = await loadYearRecords(selectedYear);
        await callWeb('__onYearData', { year: selectedYear, records: yearRecords });
        return;
      }

      if (action === 'choose-year') {
        const yearSet = new Set(listYears());
        yearSet.add(selectedYear);
        const years = Array.from(yearSet).sort((a, b) => b.localeCompare(a));
        // 与分类选择一致使用原生 Alert：年份倒序排列，取消按钮在底部
        const idx = await chooseAction(
          '选择年份',
          years.map(y => `${y} 年`),
        );
        if (idx < 0) return;
        const year = years[idx];
        if (year === selectedYear) return;
        selectedYear = year;
        const yearRecords = await loadYearRecords(selectedYear);
        await callWeb('__onYearData', { year: selectedYear, records: yearRecords });
        return;
      }

      if (action === 'choose-category') {
        // 每次点“分类”都实时读取文件，分类管理页修改后下次点击立即生效
        const options = await loadCategories();
        if (options.length === 0) {
          await presentMessage('暂无分类', '请先在分类管理页添加分类');
          return;
        }
        const idx = await chooseAction(
          '选择分类',
          options.map(c => c.name),
        );
        if (idx < 0) return;
        await callWeb('__onPromptResult', {
          field: 'category',
          value: options[idx].name,
          categoryId: options[idx].id,
        });
        return;
      }

      if (action === 'load-categories') {
        const list = await loadCategories();
        await callWeb('__onCategories', list);
        return;
      }

      if (action === 'add-category') {
        const list = await loadCategories();
        const value = await inputText('添加分类', '');
        if (value === null) return;
        const name = value.trim();
        if (!name) {
          await presentMessage('分类名无效', '分类名不能为空');
          return;
        }
        if (/[\r\n]/.test(name)) {
          await presentMessage('分类名无效', '分类名不能包含换行');
          return;
        }
        if (list.some(c => c.name === name)) {
          await presentMessage('分类已存在', name);
          return;
        }
        list.push({ id: newCategoryId(list), name });
        saveCategories(list);
        await callWeb('__onCategories', list);
        return;
      }

      if (action === 'rename-category') {
        const id = params.id || '';
        const list = await loadCategories();
        const idx = list.findIndex(c => c.id === id);
        if (idx < 0) {
          await callWeb('__onCategories', list);
          return;
        }
        const oldName = list[idx].name;
        const value = await inputText('重命名分类', oldName);
        if (value === null) return;
        const name = value.trim();
        if (!name) {
          await presentMessage('分类名无效', '分类名不能为空');
          return;
        }
        if (/[\r\n]/.test(name)) {
          await presentMessage('分类名无效', '分类名不能包含换行');
          return;
        }
        if (list.some((c, i) => i !== idx && c.name === name)) {
          await presentMessage('分类已存在', name);
          return;
        }
        if (name === oldName) {
          await callWeb('__onCategories', list);
          return;
        }
        list[idx] = { ...list[idx], name };
        // 重命名分类时按稳定 ID 批量同步所有年份的账目
        let synced = false;
        for (const year of listYears()) {
          const yearRecords = await loadYearRecords(year);
          let changed = false;
          for (const r of yearRecords) {
            if (r.categoryId === id) {
              r.category = name;
              changed = true;
            }
          }
          if (changed) {
            saveYearRecords(year, yearRecords);
            synced = true;
          }
        }
        saveCategories(list);
        if (synced) await pushData();
        await callWeb('__onCategories', list);
        return;
      }

      if (action === 'delete-category') {
        const id = params.id || '';
        const list = await loadCategories();
        const idx = list.findIndex(c => c.id === id);
        if (idx < 0) {
          await callWeb('__onCategories', list);
          return;
        }
        const name = list[idx].name;
        const alert = new Alert();
        // 标题保持单行且不设置 message，确保原生弹窗标题居中
        alert.title = `删除“${name}”分类？`;
        alert.addDestructiveAction('删除');
        alert.addCancelAction('取消');
        if ((await alert.presentAlert()) < 0) return;
        list.splice(idx, 1);
        saveCategories(list);
        await callWeb('__onCategories', list);
        return;
      }

      if (action === 'reorder-categories') {
        const current = await loadCategories();
        let order: string[] = [];
        try {
          const parsed = JSON.parse(params.order || '[]');
          if (Array.isArray(parsed)) order = parsed.map(x => String(x));
        } catch (e) {}
        const byId = new Map(current.map(c => [c.id, c]));
        const valid =
          order.length === current.length && new Set(order).size === order.length && order.every(id => byId.has(id));
        if (!valid) {
          await callWeb('__onCategories', current);
          return;
        }
        const next = order.map(id => byId.get(id) as LedgerCategory);
        saveCategories(next);
        await callWeb('__onCategories', next);
        return;
      }

      if (action === 'save') {
        let draft: Record<string, any> | null = null;
        try {
          const raw = await Promise.race([
            webView.evaluateJavaScript('window.__getDraft()'),
            new Promise<any>(resolve => Timer.schedule(2, false, () => resolve(undefined))),
          ]);
          draft = JSON.parse(String(raw));
        } catch (e) {}
        if (!draft || !draft.id) {
          await presentMessage('保存失败', '草稿数据异常');
          return;
        }
        const amount = Number(draft.amount);
        if (!Number.isFinite(amount)) {
          await presentMessage('金额无效', String(draft.amount ?? ''));
          return;
        }
        const datetime = typeof draft.datetime === 'string' ? draft.datetime.trim() : '';
        if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(datetime)) {
          await presentMessage('请选择有效日期', datetime || '(空)');
          return;
        }
        const newYear = yearFromDatetime(datetime);
        const sourceYear = /^\d{4}$/.test(String(draft.year || '')) ? String(draft.year) : newYear;
        const sourceRecords = await loadYearRecords(sourceYear);
        const idx = sourceRecords.findIndex(x => x.id === draft.id);
        if (idx < 0) {
          await presentMessage('保存失败', '找不到原记录');
          return;
        }
        const updated: LedgerRecord = {
          id: sourceRecords[idx].id,
          amount,
          datetime,
          categoryId: String(draft.categoryId || ''),
          category: String(draft.category || ''),
          note: String(draft.note || ''),
        };
        if (newYear === sourceYear) {
          sourceRecords[idx] = updated;
          saveYearRecords(sourceYear, sourceRecords);
        } else {
          sourceRecords.splice(idx, 1);
          const targetRecords = await loadYearRecords(newYear);
          const existingIdx = targetRecords.findIndex(x => x.id === updated.id);
          if (existingIdx >= 0) targetRecords[existingIdx] = updated;
          else targetRecords.push(updated);
          // 先写目标年文件，再从源年文件移除，降低失败时数据丢失的风险
          saveYearRecords(newYear, targetRecords);
          saveYearRecords(sourceYear, sourceRecords);
        }
        await pushData({ savedId: updated.id, savedYear: newYear });
        return;
      }

      if (action === 'confirm-delete') {
        const id = params.id || '';
        const requestedYear = /^\d{4}$/.test(params.year || '') ? params.year : '';
        const candidates: string[] = [];
        if (requestedYear) candidates.push(requestedYear);
        if (!candidates.includes(selectedYear)) candidates.push(selectedYear);
        for (const y of listYears()) {
          if (!candidates.includes(y)) candidates.push(y);
        }
        let targetYear = '';
        let target: LedgerRecord | undefined;
        let targetRecords: LedgerRecord[] = [];
        for (const y of candidates) {
          const list = await loadYearRecords(y);
          const found = list.find(x => x.id === id);
          if (found) {
            targetYear = y;
            target = found;
            targetRecords = list;
            break;
          }
        }
        if (!target) {
          await pushData();
          return;
        }
        const alert = new Alert();
        alert.title = '删除这条记录？';
        // 编辑页已展示记录详情，确认弹窗不再重复日期/分类/金额/备注，保持标题居中与简洁
        alert.addDestructiveAction('删除');
        alert.addCancelAction('取消');
        if ((await alert.presentAlert()) < 0) return;
        const next = targetRecords.filter(x => x.id !== id);
        saveYearRecords(targetYear, next);
        await pushData({ deletedId: id });
      }
    }

    async function processQueue() {
      if (busy) return;
      busy = true;
      try {
        while (queue.length > 0) {
          const url = queue.shift() as string;
          const action = url.slice('ledger://'.length).split('?')[0];
          const params = parseParams(url);
          try {
            await handleAction(action, params);
          } catch (e) {}
        }
      } finally {
        busy = false;
      }
    }

    webView.shouldAllowRequest = req => {
      const url = req.url || '';
      if (url.startsWith('ledger://')) {
        queue.push(url);
        // 延迟到本次导航拦截回调返回后再处理，避免在 WebKit 回调栈内直接弹原生控件，
        // 否则后续的 ledger:// 导航请求可能不再触发 shouldAllowRequest
        if (!processScheduled) {
          processScheduled = true;
          Timer.schedule(0.05, false, () => {
            processScheduled = false;
            processQueue();
          });
        }
        return false;
      }
      return true;
    };

    await webView.loadHTML(buildManageHtml(initialRecent.recent, initialRecent.total, categories, currentYear));
    await webView.present();
  }

  // ===== 小组件 =====
  function attachManageAction(stack: WidgetStack) {
    if (config.runsInWidget) {
      stack.url = 'scriptable:///run/' + encodeURIComponent(Script.name()) + '?action=manage';
    } else {
      stack.setAction('管理账本', { id: 'manage' });
    }
  }

  async function buildWidget() {
    const today = dateKey();
    const year = today.slice(0, 4);
    const month = today.slice(0, 7);
    const yearRecords = await loadYearRecords(year);

    let todayTotal = 0;
    let monthTotal = 0;
    for (const r of yearRecords) {
      const a = Number(r.amount) || 0;
      const d = String(r.datetime || '');
      if (d.slice(0, 10) === today) todayTotal += a;
      if (d.startsWith(month)) monthTotal += a;
    }

    // 最近账目优先取当年；当年不足 3 条时再向前一年补足
    let recentPool = yearRecords;
    if (yearRecords.length < 3) {
      for (const olderYear of listYears()) {
        if (recentPool.length >= 3) break;
        if (olderYear === year) continue;
        const olderRecords = await loadYearRecords(olderYear);
        recentPool = recentPool.concat(olderRecords);
      }
    }

    const widget = new ListWidget();
    widget.setPadding(14, 16, 14, 16);

    const gradient = new LinearGradient();
    gradient.colors = [new Color('1c1c1e'), new Color('2c2c2e')];
    gradient.locations = [0, 1];
    widget.backgroundGradient = gradient;

    const header = widget.addStack();
    header.centerAlignContent();
    const title = header.addText('记账');
    title.font = Font.boldSystemFont(14);
    title.textColor = new Color('ffffff');
    header.addSpacer();

    const manageStack = header.addStack();
    manageStack.centerAlignContent();
    const manage = manageStack.addText('管理');
    manage.font = Font.mediumSystemFont(12);
    manage.textColor = new Color('64d2ff');
    attachManageAction(manageStack);

    widget.addSpacer(6);

    const todayLabel = widget.addText('今日');
    todayLabel.font = Font.systemFont(11);
    todayLabel.textColor = new Color('8e8e93');

    const todayValue = widget.addText(formatAmount(todayTotal));
    todayValue.font = Font.boldSystemFont(24);
    todayValue.textColor = amountColor(todayTotal);

    widget.addSpacer(2);
    const monthText = widget.addText('本月 ' + formatAmount(monthTotal));
    monthText.font = Font.systemFont(12);
    monthText.textColor = new Color('8e8e93');

    const family = config.widgetFamily || 'medium';
    if (family !== 'small') {
      widget.addSpacer(8);
      const recent = recentPool
        .slice()
        .sort((a, b) => {
          const byTime = String(b.datetime || '').localeCompare(String(a.datetime || ''));
          if (byTime !== 0) return byTime;
          return String(b.id || '').localeCompare(String(a.id || ''));
        })
        .slice(0, 3);

      if (recent.length === 0) {
        const empty = widget.addText('暂无记录');
        empty.font = Font.systemFont(12);
        empty.textColor = new Color('8e8e93');
      } else {
        for (const r of recent) {
          const row = widget.addStack();
          row.centerAlignContent();
          const left = row.addText(r.category || '未分类');
          left.font = Font.systemFont(12);
          left.textColor = new Color('ffffff');
          left.lineLimit = 1;
          row.addSpacer();
          const right = row.addText(formatAmount(r.amount));
          right.font = Font.mediumSystemFont(12);
          right.textColor = amountColor(r.amount);
          attachManageAction(row);
        }
      }
    }

    widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
    return widget;
  }

  // ===== 入口 =====
  const actionID = args.widgetAction?.id || args.queryParameters?.action || null;

  if (actionID === 'manage') {
    await presentManage();
    Script.complete();
  } else {
    const widget = await buildWidget();
    if (config.runsInWidget) {
      Script.setWidget(widget);
    } else {
      await widget.presentMedium();
    }
    Script.complete();
  }
}

export { render };
